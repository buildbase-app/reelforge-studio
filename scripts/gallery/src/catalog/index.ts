import { buildEntry, type GalleryEntry, type ReelSpec } from './build';
import { resetCounters } from './kit';
import { BUSINESS } from './reels-business';
import { KNOWLEDGE } from './reels-knowledge';
import { LIFESTYLE } from './reels-lifestyle';
import { FLAGSHIP, POLISHED } from '../flagship/index';
import { flagshipEntry } from '../flagship/entry';

/** Every showcase reel spec, in gallery order. */
export const REELS: ReelSpec[] = [...BUSINESS, ...KNOWLEDGE, ...LIFESTYLE];

export function buildAll(): GalleryEntry[] {
  resetCounters();
  const seen = new Set<string>();
  const flagship = FLAGSHIP.map((reel) => {
    seen.add(reel.slug);
    return flagshipEntry(reel);
  });
  const polished = new Set(POLISHED);
  const out: GalleryEntry[] = [...flagship];
  for (const spec of REELS) {
    // A reel rebuilt by hand as a flagship keeps its template spec in the list,
    // so the deterministic seeds of the reels after it don't shift; it is built
    // and dropped.
    const entry = buildEntry(spec);
    if (polished.has(spec.slug)) continue;
    if (seen.has(spec.slug)) throw new Error(`duplicate slug ${spec.slug}`);
    seen.add(spec.slug);
    out.push(entry);
  }
  return out;
}
