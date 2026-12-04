import type { FlagshipReel } from './kit';
import { PLANE } from './plane';
import { ROCKET } from './rocket';
import { HEART } from './heart';
import { SCALE } from './scale';
import { WATCH } from './watch';
import { AERO } from './aero';
import { RAMEN } from './ramen';
import { HARBOR } from './harbor';

/** Hand-built flagship reels, in gallery order. */
export const FLAGSHIP: FlagshipReel[] = [PLANE, HEART, ROCKET, WATCH, SCALE, AERO, RAMEN, HARBOR];

/** Gallery reels first made from the template kit and since rebuilt by hand here (same slug). */
export const POLISHED: string[] = [AERO.slug, RAMEN.slug, HARBOR.slug];
