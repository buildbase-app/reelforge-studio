/**
 * Hand-polished reel: "Build Notes, episode 42 clip" (fictional podcast).
 * 14 s in a warm dark studio, with an on-air dot as the signature.
 *
 * The voice-over is the quote itself. The episode card sits at the top, the
 * quote reveals line by line as a pull quote, and the audio is drawn twice:
 * a mirrored waveform of 160 bars riding the playhead, and a field of 900
 * level dots behind everything that breathe with it (the element count). The
 * end card asks people to listen. Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 12;

const BODY = String.raw`
var BG=[22,19,15],CARD=[34,30,25],INK=[246,238,226],MUTE=[150,138,120],RED=[255,90,78],AMBER=[255,190,120];
var FIELD=[];for(var r=0;r<34;r++)for(var c=0;c<32;c++)FIELD.push([18+c*33.6,30+r*41,R()]);
function talk(t){/* a loudness envelope: syllables while the quote and the outro are spoken */var on=win(t,.4,6.1,.2)+win(t,6.4,9.7,.2);return on*(.45+.35*Math.abs(Math.sin(t*9.3))+.2*Math.abs(Math.sin(t*23.1)))}
function level(i,t){return cl(talk(t)*(.5+.5*Math.sin(i*.37+t*11)*Math.sin(i*.11-t*3))+.06+.04*Math.sin(i+t*2))}
function cover(t,a){if(a<=0)return;g.save();g.globalAlpha=a;rr(96,200,240,240,28,rgba(RED));
  for(var i=0;i<6;i++){g.strokeStyle='rgba(22,19,15,.85)';g.lineWidth=10;g.beginPath();g.arc(216,320,30+i*18,-.9+Math.sin(t+i)*.05,.9+Math.sin(t+i)*.05);g.stroke();ELEMENTS++}
  text('Build Notes',372,268,'600 56px "Inter Display",Inter,sans-serif',rgba(INK));text('Ep. 42 · Shipping small',372,322,'500 34px "Inter Display",Inter,sans-serif',rgba(MUTE));
  var ph=(t*1.2)%1;circ(390,388,10,rgba(RED));g.strokeStyle=rgba(RED,1-ph);g.lineWidth=3;g.beginPath();g.arc(390,388,10+ph*16,0,6.283);g.stroke();ELEMENTS++;text('On air',412,398,'500 28px "JetBrains Mono",monospace',rgba(RED));g.restore()}
function wave(t,a){if(a<=0)return;var cy=1150;for(var i=0;i<160;i++){var x=60+i*6.04;var past=x<lerp(60,1020,seg(t,.4,6.2));var h=8+level(i,t)*120;g.fillStyle=rgba(past?AMBER:MUTE,a*(past?.95:.4));g.fillRect(x,cy-h,3.6,h*2);ELEMENTS++}
  var px=lerp(60,1020,seg(t,.4,6.2));rr(60,1320,960,8,4,rgba(INK,.12*a));rr(60,1320,px-60,8,4,rgba(AMBER,a));circ(px,1324,14,rgba(INK,a));
  var sec=Math.floor(lerp(1712,1718,seg(t,.4,6.2)));text(Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'),60,1376,'500 26px "JetBrains Mono",monospace',rgba(MUTE,a));text('41:07',1020,1376,'500 26px "JetBrains Mono",monospace',rgba(MUTE,a),'right')}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  var sp=g.createRadialGradient(540,700,40,540,700,900);sp.addColorStop(0,'rgba(255,190,120,.07)');sp.addColorStop(1,'rgba(255,190,120,0)');g.fillStyle=sp;g.fillRect(0,0,W,H);ELEMENTS++;
  for(var i=0;i<FIELD.length;i++){var f=FIELD[i];var l=level(Math.floor(f[0]/6),t)*(1-Math.abs(f[1]-1150)/1400);circ(f[0],((f[1]-t*10)%1400+1400)%1400,1.5+l*3.5,rgba(AMBER,.05+.14*l))}
  var main=1-seg(t,6.2,6.8);cover(t,seg(t,.1,.6)*main);wave(t,seg(t,.2,.8)*main)}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#F6EEE2;--soft:#E6D8C2;--mute:#968A78;--accent:#FF5A4E;--on:#fff}
.q{position:absolute;left:96px;right:96px;top:540px;font:600 76px/1.08 var(--font);letter-spacing:-.035em;color:var(--ink)}
.q div{opacity:0}.q .mk{font-size:150px;line-height:.6;color:var(--accent);height:70px}
.q .hl{color:#FFBE78}
`;

const HTML = `
<div class="q"><div class="mk" data-in="0.3" data-out="6.3">“</div>
<div data-in="0.4" data-out="6.3">Ship the smallest thing</div>
<div data-in="1.7" data-out="6.3">that teaches you</div>
<div data-in="2.7" data-out="6.3"><span class="hl">something real,</span></div>
<div data-in="4" data-out="6.3">then do it again</div>
<div data-in="5.3" data-out="6.3">tomorrow.</div></div>
<div class="word" style="top:520px" data-in="6.4" data-out="12.5"><h1 style="font-size:170px">Build Notes</h1><p>New episodes every Tuesday</p><span class="cta" style="color:#fff">Listen now</span></div>
<div class="brand" style="top:1060px" data-in="7.4" data-out="12.5">Fictional podcast · host Alex Example</div>
`;

export const PODCAST: FlagshipReel = {
  slug: 'podcast-build-notes-ep42',
  title: 'Build Notes, episode 42 clip',
  category: 'Podcast clip',
  tags: ['podcast', 'quote', 'captions'],
  description: 'A podcast clip from Build Notes, a fictional show: the episode card, a pull quote revealed line by line, and the audio drawn as a waveform and a breathing field of level dots.',
  prompt:
    'Turn a quote from the fictional podcast "Build Notes" (Ep. 42, Shipping small) into a 12-second clip: an episode card with an on-air dot, the quote "Ship the smallest thing that teaches you something real, then do it again tomorrow" revealed line by line, a waveform with a playhead and a field of level dots that breathe with the voice, then an end card with "New episodes every Tuesday" and Listen now.',
  duration: DUR,
  music: 'ambient',
  sfx: [
    { at: 0.2, kind: 'pop' },
    { at: 1.7, kind: 'tick' },
    { at: 2.7, kind: 'tick' },
    { at: 4, kind: 'tick' },
    { at: 5.3, kind: 'tick' },
    { at: 7.5, kind: 'tick' },
    { at: 5.8, kind: 'riser' },
    { at: 8.6, kind: 'pop' },
    { at: 6.4, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5515, BODY)),
};
