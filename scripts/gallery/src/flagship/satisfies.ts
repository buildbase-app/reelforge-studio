/**
 * Hand-polished reel: "TypeScript: satisfies". 23 s in a dark editor.
 *
 * The code types itself in, character by character, with real syntax
 * colours; `satisfies` lands as the one accent. Then the editor shows what it
 * buys: the shape checked against Route, the exact keys kept in a hover, a
 * typed property access, and a typo caught with a squiggle and the
 * compiler's message. Behind the editor, 1,000 faint glyphs drift upward
 * (the element count). Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 24;

const BODY = String.raw`
var BG=[13,15,22],ED=[20,23,33],INK=[220,226,240],MUTE=[100,110,135],KW=[198,146,255],TY=[110,200,255],STR=[160,224,140],ACC=[255,204,92],ERR=[255,110,110],PUN=[150,160,185];
var GLY='{}<>:;=|&?[]()';var GL=[];for(var i=0;i<1080;i++)GL.push([R()*W,R()*1500,GLY[Math.floor(R()*GLY.length)],.2+R()*.6,14+R()*14]);
/* code as tokens [text, colour] per line */
var CODE=[
 [['type ',KW],['Route',TY],[' = { ',PUN],['path',INK],[': ',PUN],['string',TY],[' };',PUN]],
 [],
 [['const ',KW],['routes',INK],[' = {',PUN]],
 [['  home',INK],[': { ',PUN],['path',INK],[': ',PUN],['"/"',STR],[' },',PUN]],
 [['  docs',INK],[': { ',PUN],['path',INK],[': ',PUN],['"/docs"',STR],[' },',PUN]],
 [['} ',PUN],['satisfies',ACC],[' Record',TY],['<',PUN],['string',TY],[', ',PUN],['Route',TY],['>;',PUN]],
 [],
 [['routes',INK],['.',PUN],['docs',INK],['.',PUN],['path',INK],[';',PUN]],
 [['routes',INK],['.',PUN],['dosc',INK],['.',PUN],['path',INK],[';',PUN]]];
var LEN=CODE.map(function(l){return l.reduce(function(a,tk){return a+tk[0].length},0)});
var EX=70,EY=520,LH=54,CWD=18.1;
function typed(t,ln){/* lines 0-5 type from 2.4 to 8.2, line 7 at 14.6, line 8 at 16.6 */
  if(ln<=5){var tot=0;for(var i=0;i<=5;i++)tot+=LEN[i];var before=0;for(var i=0;i<ln;i++)before+=LEN[i];var n=Math.floor(seg(t,2.4,8.2)*tot)-before;return Math.max(0,Math.min(LEN[ln],n))}
  if(ln==7)return Math.floor(seg(t,15.3,16.3)*LEN[7]);if(ln==8)return Math.floor(seg(t,18,18.7)*LEN[8]);return 0}
function editor(t,a){if(a<=0)return;g.save();g.globalAlpha=a;
  g.shadowColor='rgba(0,0,0,.5)';g.shadowBlur=60;g.shadowOffsetY=20;rr(40,420,1000,880,28,rgba(ED));g.shadowColor='transparent';rr(40,420,1000,880,28,null,'rgba(255,255,255,.08)',2);
  for(var i=0;i<3;i++)circ(80+i*30,458,9,'rgba(255,255,255,.14)');text('config.ts',540,467,'500 24px "JetBrains Mono",monospace',rgba(MUTE),'center');
  g.font='500 30px "JetBrains Mono","DejaVu Sans Mono",monospace';var cur=null;
  for(var ln=0;ln<CODE.length;ln++){var y=EY+ln*LH+40;text(String(ln+1),EX+20,y,'500 24px "JetBrains Mono",monospace',rgba(MUTE,.6),'right');g.font='500 30px "JetBrains Mono","DejaVu Sans Mono",monospace';g.textAlign='left';var n=typed(t,ln);var x=EX+50;var k=0;
    for(var j=0;j<CODE[ln].length;j++){var tk=CODE[ln][j];for(var c=0;c<tk[0].length;c++){if(k>=n)break;var ch=tk[0][c];var col=tk[1];        g.fillStyle=rgba(col);g.fillText(ch,x,y);ELEMENTS++;x+=CWD;k++}}
    if(n>0&&n<LEN[ln])cur=[x,y]}
  if(cur&&Math.floor(t*3)%2==0){rr(cur[0]+2,cur[1]-28,4,36,2,rgba(INK))}
  /* the satisfies highlight */var sh=win(t,8,15,.4);if(sh>0){rr(EX+50+2*CWD-6,EY+5*LH+6,9*CWD+12,46,8,rgba(ACC,.12*sh),rgba(ACC,.6*sh),2)}
  g.restore()}
function hover(x,y,w,lines,a,col){if(a<=0)return;g.save();g.globalAlpha=a;g.translate(0,(1-eo(a))*14);var h=30+lines.length*40;rr(x,y,w,h,14,'rgba(30,34,48,.98)',rgba(col||INK,.25),2);
  for(var i=0;i<lines.length;i++){var xx=x+24;for(var j=0;j<lines[i].length;j++){var tk=lines[i][j];text(tk[0],xx,y+48+i*40,'500 26px "JetBrains Mono",monospace',rgba(tk[1]));g.font='500 26px "JetBrains Mono",monospace';xx+=g.measureText(tk[0]).width}}g.restore()}
function squiggle(t,a){if(a<=0)return;var x0=EX+50+7*CWD,y=EY+8*LH+50;g.strokeStyle=rgba(ERR,a);g.lineWidth=3;g.beginPath();for(var i=0;i<=24;i++){var x=x0+i*3;var yy=y+(i%2?4:-1);if(i==0)g.moveTo(x,yy);else g.lineTo(x,yy)}g.stroke();ELEMENTS++}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  for(var i=0;i<GL.length;i++){var q=GL[i];var y=((q[1]-t*q[3]*40)%1500+1500)%1500;text(q[2],q[0]+Math.sin(t*.5+i)*6,y,'500 '+Math.round(q[4])+'px "JetBrains Mono",monospace',rgba(TY,.07))}
  editor(t,seg(t,.3,.8)*(1-.85*seg(t,20.3,20.9)));
  var hb=1-seg(t,2,2.4);if(hb>0&&t>.3){g.save();g.globalAlpha=hb*seg(t,.4,.9);g.font='500 30px "JetBrains Mono",monospace';text('const routes: Record<string, Route>',EX+50,EY+2*LH+40,'500 30px "JetBrains Mono",monospace',rgba(MUTE));g.restore();
    hover(300,EY+3*LH+20,640,[[['routes',INK],['.',PUN],['dosc',INK],[': ',PUN],['Route',TY]],[['keys widened to string',ERR]]],hb*seg(t,.9,1.3),ERR)}
  var hk=win(t,9,11.9,.35);hover(300,EY+6*LH+10,640,[[['type ',KW],['Route',TY],[' = { ',PUN],['path',INK],[': ',PUN],['string',TY],[' }',PUN]],[['✓ shape checked',STR]]],hk,STR);
  var hv=win(t,12.1,15,.35);hover(300,EY+6*LH+10,640,[[['const ',KW],['routes',INK],[': {',PUN]],[['  home',INK],[': { ',PUN],['path',INK],[': ',PUN],['"/"',STR],[' }',PUN]],[['  docs',INK],[': { ',PUN],['path',INK],[': ',PUN],['"/docs"',STR],[' }',PUN]],[['}',PUN]]],hv,TY);
  var hp=win(t,16.1,17.9,.3);hover(560,EY+7*LH+56,440,[[['(property) ',MUTE],['path',INK],[': ',PUN],['string',TY]]],hp,TY);
  squiggle(t,seg(t,18.7,19)*(1-seg(t,20.3,20.9)));var he=win(t,18.8,20.4,.3);hover(120,EY+9*LH+40,840,[[["Property 'dosc' does not exist.",ERR]],[["Did you mean 'docs'?",INK]]],he,ERR)}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#DCE2F0;--soft:#B7C0D8;--mute:#6E7A99;--accent:#FFCC5C;--on:#1A1200;--font:Inter,"Inter Display",sans-serif}
.cap{top:150px}.cap h2{font-size:100px}
.cap code{font:600 .9em "JetBrains Mono",monospace;color:var(--accent);letter-spacing:-.03em}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="2.3"><div class="k">TypeScript tip</div><h2>Stop widening<br>your types</h2></div>
<div class="cap" data-in="2.4" data-out="8.5"><div class="k">config.ts</div><h2>Use <code>satisfies</code></h2></div>
<div class="cap" data-in="8.8" data-out="11.9"><div class="k">1 / 2</div><h2 style="font-size:84px">Checks the shape</h2></div>
<div class="cap" data-in="12" data-out="15.1"><div class="k">2 / 2</div><h2 style="font-size:84px">Keeps exact keys</h2></div>
<div class="cap" data-in="15.2" data-out="20.3"><div class="k">So</div><h2 style="font-size:84px">Typos get caught</h2></div>
<div class="word" style="top:560px" data-in="20.4" data-out="24.5"><h1 style="font-size:130px">Check the shape.<br><span style="color:var(--accent)">Keep the types.</span></h1><p style="font-family:'JetBrains Mono',monospace;font-size:40px">x satisfies T</p></div>
`;

export const SATISFIES: FlagshipReel = {
  slug: 'typescript-satisfies-tip',
  title: 'TypeScript: satisfies',
  category: 'Coding tip',
  tags: ['coding', 'typescript', 'tip'],
  description: 'A coding tip in a dark editor: the code types itself in, satisfies lands as the accent, then hovers show the checked shape and the exact keys, and a typo gets a squiggle.',
  prompt:
    'A 24-second coding tip about TypeScript\'s satisfies operator, in a dark editor. The code types itself in (a Route type and a routes object ending in "satisfies Record<string, Route>"), then hovers show the shape checked and the exact keys kept, routes.docs.path is typed, and a typo (routes.dosc) gets a red squiggle with "Did you mean docs?". End on "Check the shape. Keep the types." Voice-over, music and sound effects.',
  duration: DUR,
  music: 'lofi',
  sfx: [
    { at: 8, kind: 'pop' },
    { at: 9, kind: 'tick' },
    { at: 12.1, kind: 'tick' },
    { at: 16.1, kind: 'tick' },
    { at: 18.7, kind: 'thump' },
    { at: 20.4, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5313, BODY)),
};
