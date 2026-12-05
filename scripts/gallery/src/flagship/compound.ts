/**
 * Hand-polished reel: "Compound interest, visually". 23 s on deep green, an
 * education piece (not financial advice).
 *
 * $1,000 at 7% for ten years as eleven columns of coins, $10 a coin. The
 * coins come in three shades: the original $1,000, simple interest, and the
 * interest earned on interest, which grows each year and is the one accent.
 * The faint outline of every coin breathes from the first frame, then the
 * years fill in, the snowball lights up, and the "time beats rate" sum
 * follows. Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 23;

const BODY = String.raw`
var BG=[8,30,26],PRIN=[120,150,140],SIMP=[110,200,170],IOI=[190,255,210],INK=[232,246,240],MUTE=[110,150,138];
var COLS=[];for(var y=0;y<=10;y++){var B=1000*Math.pow(1.07,y);var n=Math.round(B/10),p=100,s=Math.round(7*y),o=n-p-s;COLS.push({n:n,p:p,s:s,o:o,B:B})}
var CW=74,GAP=6,X0=540-(11*CW+10*GAP)/2,BASE=1300;
function coinPos(y,i){var x=X0+y*(CW+GAP)+6+(i%5)*13.6,yy=BASE-10-Math.floor(i/5)*12.6;return [x,yy]}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  var gl=g.createRadialGradient(540,1300,40,540,1300,900);gl.addColorStop(0,'rgba(120,220,180,.10)');gl.addColorStop(1,'rgba(120,220,180,0)');g.fillStyle=gl;g.fillRect(0,0,W,H);ELEMENTS++;
  var hl=win(t,7,13.3,.5);var dimAll=1-.55*win(t,13.3,15.8,.5);var end=seg(t,15.7,16.5);
  for(var y=0;y<=10;y++){var C=COLS[y];var fill=y==0?seg(t,.4,1.4):seg(t,3.6+(y-1)*.27,3.9+(y-1)*.27);
    for(var i=0;i<C.n;i++){var p=coinPos(y,i);var br=Math.sin(t*1.6+i*.21+y*.7)*1.2;var kind=i<C.p?0:i<C.p+C.s?1:2;
      var col=kind==0?PRIN:kind==1?SIMP:mix(SIMP,IOI,1);var on=fill>=1||i/C.n<fill;var a=on?(kind==2?lerp(.85,1,hl):lerp(.85,.35,hl)):.07;
      if(kind==2&&on&&hl>0)col=mix(SIMP,IOI,hl);a*=dimAll*(.82+.18*Math.sin(t*3-p[0]/70-p[1]/90));a=lerp(a,a*.35,end);if(!on){p=[p[0]+Math.cos(t*2.4+i)*1.8,p[1]+Math.sin(t*2.4+i)*1.8]}circ(p[0],p[1]+br,5.4+(kind==2&&on?hl*.8:0),rgba(col,a))}
    text(y==0?'Now':'Y'+y,X0+y*(CW+GAP)+CW/2-4,BASE+40,'500 22px "JetBrains Mono",monospace',rgba(MUTE,(fill>0?.9:.3)*dimAll*(1-end)),'center')}
  /* the curve over the tops */var cf=seg(t,3.6,6.4);if(cf>0){g.strokeStyle=rgba(IOI,.8*dimAll*(1-end));g.lineWidth=4;g.beginPath();for(var k=0;k<=100*cf;k++){var yy=k/10;var B=1000*Math.pow(1.07,yy);var x=X0+yy*(CW+GAP)+CW/2-4,y=BASE-10-Math.ceil(B/50)*12.6-16;if(k==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#E8F6F0;--soft:#C4E2D6;--mute:#7FA99A;--card:rgba(10,40,34,.9);--line:rgba(190,255,210,.18);--accent:#BEFFD2;--on:#06201A}
.cap{top:150px}.cap h2{font-size:104px}
.legend{position:absolute;left:96px;right:96px;top:1370px;display:flex;gap:30px;justify-content:center;font:500 28px/1 "JetBrains Mono",monospace;color:var(--soft)}
.legend div{opacity:0}.legend i{display:inline-block;width:20px;height:20px;border-radius:50%;margin-right:10px;vertical-align:-2px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="3.2"><div class="k">$1,000 at 7% a year</div><h2>Compound<br>interest</h2></div>
<div class="cap" data-in="3.5" data-out="6.6"><div class="k">After 10 years</div><h2>$<span data-count="1967" data-from="1000" data-a="3.6" data-b="6.4">1,000</span></h2></div>
<div class="cap" data-in="6.7" data-out="13.2"><div class="k">Why it snowballs</div><h2>Interest on<br><em>your interest</em></h2></div>
<div class="legend"><div data-in="7.7" data-out="13.2"><i style="background:#78968C"></i>your $1,000</div><div data-in="8.4" data-out="13.2"><i style="background:#6EC8AA"></i>interest</div><div data-in="9.1" data-out="13.2"><i style="background:#BEFFD2"></i>on interest</div></div>
<div class="cap" data-in="13.4" data-out="15.7"><div class="k">Time beats rate</div><h2 style="font-size:92px">Same $1,000</h2></div>
<div class="facts" style="top:620px">
 <div class="fact" data-in="13.6" data-out="15.7"><span>10% for 10 years</span><strong>$2,594</strong></div>
 <div class="fact" data-in="14.2" data-out="15.7"><span>7% for 20 years</span><strong style="color:var(--accent)">$3,870</strong></div>
</div>
<div class="word" style="top:560px" data-in="15.8" data-out="23.5"><h1 style="font-size:160px">Start small.<br><span style="color:var(--accent)">Start early.</span></h1></div>
<div class="brand" style="top:1000px" data-in="18.4" data-out="23.5">Education only, not financial advice · 1 coin = $10</div>
`;

export const COMPOUND: FlagshipReel = {
  slug: 'compound-interest-explainer',
  title: 'Compound interest, visually',
  category: 'Explainer',
  tags: ['education', 'finance', 'math'],
  description: 'Compound interest as coins: $1,000 at 7% for ten years in eleven columns, with the interest earned on interest lit up as the snowball, then time against rate.',
  prompt:
    'Explain compound interest visually in 23 seconds: $1,000 at 7% for ten years as eleven columns of $10 coins growing to $1,967, in three shades (the original money, simple interest, and interest on interest, which lights up as the snowball); then "time beats rate" (10% for 10 years is $2,594, 7% for 20 years is $3,870); end on "Start small. Start early." Education only, not financial advice. Deep green, voice-over, music and sound effects.',
  duration: DUR,
  music: 'ambient',
  sfx: [
    { at: 3.6, kind: 'riser' },
    { at: 6.4, kind: 'pop' },
    { at: 9.1, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5212, BODY)),
};
