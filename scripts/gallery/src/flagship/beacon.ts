/**
 * Hand-polished reel: "Beacon uptime dashboard" (fictional product). 22 s on
 * a night-shift graphite screen.
 *
 * A globe of 1,100 dots turns slowly behind everything, with the monitored
 * regions as live status dots (the signature). Acts: 90 days of uptime as a
 * ring of daily bars around the globe (99.98%), the p95 response time line
 * falling from 420 ms to 180 ms, one region going amber and the alert
 * reaching four channels in ten seconds, then the end card. Nothing is drawn
 * below y=1440 (the burned captions).
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 22;

const BODY = String.raw`
var BG=[14,17,22],DOT=[148,163,184],OK=[61,220,151],WARN=[245,181,68],INK=[241,245,249],MUTE=[100,116,139];
var GLOBE=[];for(var i=0;i<1100;i++){var y=1-2*(i+.5)/1100,r=Math.sqrt(1-y*y),th=i*2.39996;GLOBE.push([Math.cos(th)*r,y,Math.sin(th)*r])}
var REG=[[.3,.42,'eu-west'],[1.9,.5,'us-east'],[2.6,.2,'us-west'],[4.4,.1,'ap-south'],[5.2,.38,'ap-east'],[3.5,-.45,'sa-east']];
function globe(t,cx,cy,rad,a,alert){if(a<=0)return;var rot=t*.22;
  var gg=g.createRadialGradient(cx-rad*.3,cy-rad*.3,rad*.1,cx,cy,rad*1.1);gg.addColorStop(0,'rgba(61,220,151,.07)');gg.addColorStop(1,'rgba(14,17,22,0)');g.fillStyle=gg;g.beginPath();g.arc(cx,cy,rad*1.1,0,6.283);g.fill();ELEMENTS++;
  for(var i=0;i<GLOBE.length;i++){var p=GLOBE[i];var x=p[0]*Math.cos(rot)+p[2]*Math.sin(rot),z=-p[0]*Math.sin(rot)+p[2]*Math.cos(rot);var tilt=.35;var y=p[1]*Math.cos(tilt)-z*Math.sin(tilt);z=p[1]*Math.sin(tilt)+z*Math.cos(tilt);
    var front=z>0;circ(cx+x*rad,cy+y*rad,front?2.6:1.6,rgba(DOT,a*(front?.55:.14)))}
  for(var k=0;k<REG.length;k++){var lon=REG[k][0]+rot,lat=REG[k][1];var x=Math.cos(lat)*Math.sin(lon),z=Math.cos(lat)*Math.cos(lon),y0=-Math.sin(lat);var y=y0*Math.cos(.35)-z*Math.sin(.35);z=y0*Math.sin(.35)+z*Math.cos(.35);if(z<0)continue;
    var bad=alert>0&&k==1;var col=bad?WARN:OK;var ph=(t*1.2+k*.3)%1;circ(cx+x*rad,cy+y*rad,9,rgba(col,a));g.strokeStyle=rgba(col,a*(1-ph)*.8);g.lineWidth=3;g.beginPath();g.arc(cx+x*rad,cy+y*rad,10+ph*(bad?60:26),0,6.283);g.stroke();ELEMENTS++}}
function uptimeRing(t,cx,cy,r,f,a){if(a<=0)return;for(var d=0;d<90;d++){if(d/90>f)break;var an=-Math.PI/2+d/90*6.283;var maint=d==61;var h=maint?26:34+6*Math.sin(d*1.3+t*2);
    g.strokeStyle=rgba(maint?WARN:OK,a*(maint?.9:.85));g.lineWidth=11;g.lineCap='round';g.beginPath();g.moveTo(cx+Math.cos(an)*r,cy+Math.sin(an)*r);g.lineTo(cx+Math.cos(an)*(r+h),cy+Math.sin(an)*(r+h));g.stroke();ELEMENTS++}}
var PTS=[420,380,400,310,290,240,230,180];
function chart(t,a,f){if(a<=0)return;g.save();g.globalAlpha=a;var x0=120,x1=960,y0=1260,y1=760;function Y(v){return lerp(y0,y1,(v-100)/400)}
  g.strokeStyle=rgba(INK,.08);g.lineWidth=2;for(var v=100;v<=500;v+=100){g.beginPath();g.moveTo(x0,Y(v));g.lineTo(x1,Y(v));g.stroke();text(v+' ms',x0,Y(v)-10,'500 22px "JetBrains Mono",monospace',rgba(MUTE),'left')}
  ['W1','W4','W8'].forEach(function(l,i){text(l,lerp(x0,x1,[0,3/7,1][i]),y0+40,'500 22px "JetBrains Mono",monospace',rgba(MUTE),'center')});
  /* the line, drawn to f, as many short segments so it can be revealed smoothly */
  var N=140,pts=[];for(var i=0;i<=N;i++){var u=i/N*7;var k=Math.floor(Math.min(6.999,u)),fr=u-k;var s=fr*fr*(3-2*fr);pts.push([lerp(x0,x1,i/N),Y(lerp(PTS[k],PTS[k+1],s))])}
  var n=Math.floor(f*N);if(n>0){var ag=g.createLinearGradient(0,y1,0,y0);ag.addColorStop(0,'rgba(61,220,151,.22)');ag.addColorStop(1,'rgba(61,220,151,0)');g.fillStyle=ag;g.beginPath();g.moveTo(pts[0][0],y0);for(var i=0;i<=n;i++)g.lineTo(pts[i][0],pts[i][1]);g.lineTo(pts[n][0],y0);g.closePath();g.fill();ELEMENTS++;
    g.strokeStyle=rgba(OK);g.lineWidth=6;for(var i=1;i<=n;i++){g.beginPath();g.moveTo(pts[i-1][0],pts[i-1][1]);g.lineTo(pts[i][0],pts[i][1]);g.stroke();ELEMENTS++}
    circ(pts[n][0],pts[n][1],12,rgba(OK));var ph=(t*1.5)%1;g.strokeStyle=rgba(OK,1-ph);g.lineWidth=3;g.beginPath();g.arc(pts[n][0],pts[n][1],12+ph*30,0,6.283);g.stroke();ELEMENTS++}
  /* the CDN switch marker */var mx=lerp(x0,x1,3/7);var ma=seg(t,9,9.6);g.setLineDash([8,10]);g.strokeStyle=rgba(INK,.3*ma);g.lineWidth=2;g.beginPath();g.moveTo(mx,y1-20);g.lineTo(mx,y0);g.stroke();g.setLineDash([]);ELEMENTS++;
  text('CDN switch',mx+14,y1+4,'500 24px "JetBrains Mono",monospace',rgba(INK,.6*ma),'left');g.restore()}
var CH=[['Push','in 10 s'],['Webhook','any URL'],['On-call','rotations'],['Status page','built in']];
function alerts(t,a){if(a<=0)return;g.save();g.globalAlpha=a;for(var i=0;i<4;i++){var at=[15.6,16.4,17,17.6][i];var f=back(seg(t,at,at+.5));if(f<=0)continue;var x=96+(i%2)*452,y=1000+Math.floor(i/2)*190;
  g.save();g.translate(x+212,y+80);g.scale(.9+.1*f,.9+.1*f);g.globalAlpha=a*cl(f);rr(-212,-80,424,160,24,rgba([24,29,37]),rgba(OK,.25),2);circ(-170,-30,10,rgba(OK));
  text(CH[i][0],-146,-20,'600 40px "Inter Display",Inter,sans-serif',rgba(INK),'left');text(CH[i][1],-146,36,'500 28px "JetBrains Mono",monospace',rgba(MUTE),'left');g.restore()}
  /* the signal: a pulse from the amber region to the cards */var sf=seg(t,13,14.6);if(sf>0&&sf<1){for(var k=0;k<24;k++){var u=cl(sf*1.3-k*.012);circ(lerp(470,540,u),lerp(700,980,u),6-k*.2,rgba(WARN,.8-k*.03))}}g.restore()}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  /* faint scan grid */g.strokeStyle='rgba(148,163,184,.04)';g.lineWidth=1;for(var x=0;x<=W;x+=60){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke();ELEMENTS++}
  var act2=eio(seg(t,6.8,7.6)),back3=eio(seg(t,11.4,12.2)),end=eio(seg(t,19.2,20));
  var cy=lerp(lerp(lerp(940,560,act2),620,back3),920,end),rad=lerp(lerp(lerp(330,170,act2),190,back3),250,end);var ga=lerp(lerp(1,.55,act2),1,back3);
  globe(t,540,cy,rad,ga,seg(t,12.2,12.5)*(1-seg(t,19,19.4)));
  uptimeRing(t,540,cy,rad+48,eo(seg(t,.6,4.8)),1-seg(t,6.4,7));
  chart(t,win(t,7.2,11.6,.5),eio(seg(t,7.6,11.2)));
  alerts(t,win(t,12.4,19.2,.5))}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#F1F5F9;--soft:#CBD5E1;--mute:#64748B;--card:rgba(24,29,37,.9);--line:rgba(148,163,184,.16);--accent:#3DDC97;--on:#06140D;--font:Inter,"Inter Display",sans-serif}
.num{font-variant-numeric:tabular-nums}
.live{display:inline-block;width:26px;height:26px;border-radius:50%;background:#3DDC97;margin-right:18px;vertical-align:4px;box-shadow:0 0 0 10px rgba(61,220,151,.16)}
`;

const HTML = `
<div class="cap c" data-in="0.3" data-out="6.4"><div class="k">Uptime · last 90 days · all regions</div><h2 class="num" style="font-size:176px"><span data-count="99.98" data-from="95" data-dp="2" data-a=".6" data-b="4.8">95.00</span>%</h2></div>
<div class="lbl" style="top:1350px;left:0;right:0;text-align:center" data-in="3.2" data-out="6.4">1 maintenance window · day 62</div>
<div class="cap" data-in="7.2" data-out="11.6"><div class="k">p95 response time</div><h2 class="num"><span data-count="180" data-from="420" data-a="7.6" data-b="11.2">420</span> ms</h2></div>
<div class="cap" data-in="11.8" data-out="19.1" style="top:170px"><div class="k">us-east · latency spike</div><h2 style="font-size:104px">Alerts where<br>you are</h2></div>
<div class="word" style="top:300px" data-in="19.3" data-out="22.5"><h1 style="font-size:190px">Beacon</h1><p><i class="live"></i>All systems normal</p></div>
<div class="brand" style="top:1300px" data-in="20" data-out="22.5">beacon.example · fictional product · sample data</div>
`;

export const BEACON: FlagshipReel = {
  slug: 'beacon-uptime-dashboard',
  title: 'Beacon uptime dashboard',
  category: 'SaaS feature demo',
  tags: ['saas', 'devops', 'monitoring'],
  description:
    'A night-shift reel for Beacon, a fictional uptime monitor: a dot globe ringed by 90 days of uptime bars, a response-time line falling to 180 ms, and an alert that reaches four channels.',
  prompt:
    'A 22-second reel for Beacon, a fictional uptime monitor, in a dark technical style. A slowly turning dot globe with live region markers, ringed by 90 daily uptime bars reading 99.98%; the p95 response time falling from 420 ms to 180 ms after a CDN switch; one region going amber and the alert reaching push, webhook, on-call and the status page; then the Beacon end card. Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'pulse',
  sfx: [
    { at: 4.8, kind: 'chime' },
    { at: 9, kind: 'tick' },
    { at: 11.2, kind: 'pop' },
    { at: 12.2, kind: 'thump' },
    { at: 13, kind: 'riser' },
  ],
  html: composition(DUR, HTML, CSS, script(4303, BODY)),
};
