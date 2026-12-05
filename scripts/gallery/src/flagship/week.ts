/**
 * Hand-polished reel: "Where the work week goes" (sample data). 23 s on a
 * midnight background.
 *
 * One idea carries the whole reel: the 40-hour week as 1,200 dots, two
 * minutes each. They start scattered, sort into four bars (meetings 14 h,
 * focused work 11 h, email and chat 9 h, admin 6 h), bend into a ring where
 * meetings are 35%, and settle into a Monday-to-Friday calendar where two
 * mornings get blocked for focus. Meetings carry the one accent; the rest
 * are neutral steps. Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 24;

const BODY = String.raw`
var BG=[11,16,32],INK=[232,236,245],MUTE=[110,120,145],AMB=[245,165,36],SKY=[125,211,252];
var GT=[3.6,6.2,8.2,10];var CATS=[['Meetings',14],['Focused work',11],['Email & chat',9],['Admin',6]];var SHADE=[AMB,[200,206,220],[150,158,178],[105,114,138]];
var D=[];var k0=[0,0,0,0];for(var c=0;c<4;c++)for(var k=0;k<CATS[c][1]*30;k++)D.push({c:c,k:k,x:R()*W,y:160+R()*1260,p:R()*6.283,s:.4+R()*.8});
/* calendar slots: 5 days x 8 hours x 30 dots; meetings spread through the week, two mornings protected */
var SLOT=[];for(var d=0;d<5;d++)for(var h=0;h<8;h++)SLOT.push([d,h]);
var order=SLOT.map(function(s,i){return [((i*37)%40),i]}).sort(function(a,b){return a[0]-b[0]}).map(function(a){return a[1]});
function calPos(i){var slot=SLOT[order[Math.floor(i/30)]],m=i%30;return [130+slot[0]*168+(m%6)*22,640+slot[1]*80+Math.floor(m/6)*13]}
function protectedSlot(i){var s=SLOT[order[Math.floor(i/30)]];return (s[0]==1||s[0]==3)&&s[1]<3}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  var toBars=eio(seg(t,2.2,3.8)),toRing=eio(seg(t,11.8,13)),toCal=eio(seg(t,16,17.2));var guard=eo(seg(t,17.4,18.8));
  /* bar labels and values */var la=win(t,3.2,11.9,.4);if(la>0){for(var c=0;c<4;c++){var y=600+c*180;text(CATS[c][0],140,y-22,'500 34px "Inter Display",Inter,sans-serif',rgba(c==0?AMB:INK,la*(c==0?1:.8*seg(t,GT[c],GT[c]+.5))));
      var gr=seg(t,GT[c],GT[c]+(c==0?2:1.2));text(Math.round(CATS[c][1]*gr)+' h',940,y-22,'600 40px "Inter Display",Inter,sans-serif',rgba(c==0?AMB:INK,la*gr),'right')}}
  /* ring labels */var ra=win(t,12.4,16,.4);if(ra>0){g.strokeStyle=rgba(INK,.1*ra);g.lineWidth=2;g.beginPath();g.arc(540,930,236,0,6.283);g.stroke();ELEMENTS++}
  /* calendar frame */var ca=seg(t,16.1,16.9)*(1-seg(t,20.8,21.4));if(ca>0){var days=['Mon','Tue','Wed','Thu','Fri'];for(var d=0;d<5;d++){text(days[d],130+d*168+55,610,'500 28px "JetBrains Mono",monospace',rgba(d==1||d==3?SKY:MUTE,ca*(d==1||d==3?lerp(.6,1,guard):.8)),'center')}
    for(var h=0;h<8;h++)text((9+h)+':00',110,672+h*80,'500 20px "JetBrains Mono",monospace',rgba(MUTE,ca*.7),'right');
    if(guard>0){for(var d=1;d<5;d+=2){rr(118+d*168,626,152,236,16,rgba(SKY,.12*guard*ca),rgba(SKY,.8*guard*ca),3)}}}
  var nIdx=0;var cnt=[0,0,0,0];
  for(var i=0;i<D.length;i++){var q=D[i];
    var cx=q.x+Math.sin(t*q.s+q.p)*50,cy=q.y+Math.cos(t*q.s*.8+q.p)*50;
    var grow=seg(t,GT[q.c],GT[q.c]+(q.c==0?2:1.2));var col=Math.floor(q.k/6),row=q.k%6;var shown=col/(CATS[q.c][1]*5)<=grow;
    var ox=Math.cos(t*2.4+i)*2.2,oy=Math.sin(t*2.4+i)*2.2;var bx=140+col*11.6+ox,by=600+q.c*180+row*12+oy;if(!shown){bx=cx;by=cy}
    var gi=i;var an=-Math.PI/2+gi/D.length*6.283;var rad=270+(q.k%6)*14;var rx=540+Math.cos(an)*rad+ox,ry=930+Math.sin(an)*rad+oy;
    var cp=calPos(i);var calx=cp[0]+ox,caly=cp[1]+oy;
    var x=lerp(lerp(lerp(cx,bx,toBars),rx,toRing),calx,toCal),y=lerp(lerp(lerp(cy,by,toBars),ry,toRing),caly,toCal);
    var end=seg(t,20.8,21.6);x=lerp(x,cx,eio(end));y=lerp(y,cy,eio(end));
    var c=SHADE[q.c];var a=.85;if(toCal>.5&&guard>0&&protectedSlot(i)){c=mix(c,SKY,guard)}if(!shown&&toRing<.5)a*=.3;if(end>0)a=lerp(a,.25,end);if(y<500)a*=lerp(.3,1,toBars*(1-end));
    circ(x,y,4.2,rgba(c,a))}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#E8ECF5;--soft:#C3CADB;--mute:#6E7891;--accent:#F5A524;--on:#1A1000}
.cap{top:150px}.cap h2{font-size:100px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="2.3"><div class="k">A sample week, in charts</div><h2>Where does<br>your week go?</h2></div>
<div class="cap" data-in="2.4" data-out="11.8"><div class="k">Hours per week · sample data</div><h2>Meetings: <em><span data-count="14" data-a="3.6" data-b="5.6">0</span> h</em></h2></div>
<div class="cap c" data-in="12" data-out="16"><div class="k">Meetings share</div><h2><em><span data-count="35" data-a="12.4" data-b="14.6">0</span>%</em></h2><p>of a 40-hour week</p></div>
<div class="cap" data-in="16.2" data-out="20.8"><div class="k">Takeaway</div><h2>Guard two<br>mornings a week</h2></div>
<div class="chip" style="top:1340px;color:#7DD3FC" data-in="19.1" data-out="20.8">Book them like meetings</div>
<div class="word" style="top:640px" data-in="20.9" data-out="24.5"><h1 style="font-size:150px">Your week,<br>on purpose</h1></div>
<div class="brand" style="top:1040px" data-in="21.4" data-out="24.5">Sample data for illustration · 1 dot = 2 minutes</div>
`;

export const WEEK: FlagshipReel = {
  slug: 'remote-work-data-story',
  title: 'Where the work week goes',
  category: 'Data story',
  tags: ['data', 'charts', 'work'],
  description: 'A data story where a sample 40-hour week is 1,200 dots: they sort into bars, bend into a ring where meetings are 35%, and settle into a calendar with two mornings guarded.',
  prompt:
    'A 24-second data-story reel about a sample knowledge-worker week, clearly labelled as sample data. 1,200 dots (two minutes each) start scattered, sort into four bars (meetings 14 h, focused work 11 h, email and chat 9 h, admin 6 h), bend into a ring where meetings are 35% of a 40-hour week, then settle into a Monday-to-Friday calendar where two mornings are blocked for focus. Midnight theme, meetings in the one accent, voice-over, music and sound effects.',
  duration: DUR,
  music: 'lofi',
  sfx: [
    { at: 3.6, kind: 'pop' },
    { at: 6.2, kind: 'tick' },
    { at: 8.2, kind: 'tick' },
    { at: 10, kind: 'tick' },
    { at: 2.2, kind: 'riser' },
    { at: 11.8, kind: 'whoosh' },
    { at: 14.6, kind: 'pop' },
    { at: 17.4, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4808, BODY)),
};
