/**
 * Sound-effect cues for a flagship reel, taken from its own timeline: every
 * caption entrance gets a whoosh (the opening one a thump), every label or
 * HUD chip a soft tick, every fact row a pop and the end card a chime. A
 * reel's `sfx` adds cues the markup can't show, such as a counter landing or
 * the ticks of an escapement. Cues of the same kind closer than 0.15 s are
 * merged, so a stack of labels doesn't machine-gun.
 */
import type { SfxCue, SfxKind } from '../sfx';
import type { FlagshipReel } from './kit';

const BY_CLASS: [RegExp, SfxKind][] = [
  [/\bcap\b/, 'whoosh'],
  [/\bfact\b/, 'pop'],
  [/\bbrand\b/, 'chime'],
  [/\b(lbl|pill|hud)\b/, 'tick'],
];

/** Default loudness per kind, under a music bed at 0.55. */
export const SFX_VOLUME: Record<SfxKind, number> = { whoosh: 0.5, pop: 0.6, tick: 0.45, thump: 0.8, chime: 0.6, riser: 0.5 };

export function flagshipCues(reel: FlagshipReel): SfxCue[] {
  const cues: SfxCue[] = [];
  for (const m of reel.html.matchAll(/<div class="([^"]*)"[^>]*?data-in="([0-9.]+)"/g)) {
    const cls = m[1]!;
    const at = Number(m[2]);
    const hit = BY_CLASS.find(([re]) => re.test(cls));
    if (!hit) continue;
    cues.push({ at, kind: hit[1] });
  }
  const first = cues.filter((c) => c.kind === 'whoosh').sort((a, b) => a.at - b.at)[0];
  if (first && first.at < 1) first.kind = 'thump';
  cues.push(...(reel.sfx ?? []));
  cues.sort((a, b) => a.at - b.at || a.kind.localeCompare(b.kind));
  const out: SfxCue[] = [];
  for (const c of cues) {
    if (c.at < 0 || c.at >= reel.duration) continue;
    if (out.some((o) => o.kind === c.kind && Math.abs(o.at - c.at) < 0.15)) continue;
    out.push({ at: c.at, kind: c.kind, volume: c.volume ?? SFX_VOLUME[c.kind] });
  }
  return out;
}
