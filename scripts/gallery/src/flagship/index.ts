import type { FlagshipReel } from './kit';
import { PLANE } from './plane';
import { ROCKET } from './rocket';
import { HEART } from './heart';
import { SCALE } from './scale';
import { WATCH } from './watch';
import { AERO } from './aero';
import { RAMEN } from './ramen';
import { HARBOR } from './harbor';
import { LUMEN } from './lumen';
import { FIELDNOTE } from './fieldnote';
import { BEACON } from './beacon';
import { POCKET } from './pocket';
import { COAST } from './coast';
import { LOFT } from './loft';
import { SOLAR } from './solar';
import { WEEK } from './week';
import { MARKET } from './market';
import { SNEAKER } from './sneaker';
import { SQUAT } from './squat';
import { COMPOUND } from './compound';
import { SATISFIES } from './satisfies';
import { LYRIC } from './lyric';
import { PODCAST } from './podcast';
import { ROOM } from './room';
import { VERSUS } from './versus';

/** Gallery reels first made from the template kit and since rebuilt by hand (same slug). */
const REBUILT: FlagshipReel[] = [AERO, RAMEN, HARBOR, LUMEN, FIELDNOTE, BEACON, POCKET, COAST, LOFT, SOLAR, WEEK, MARKET, SNEAKER, SQUAT, COMPOUND, SATISFIES, LYRIC, PODCAST, ROOM, VERSUS];

/** Hand-built flagship reels, in gallery order. */
export const FLAGSHIP: FlagshipReel[] = [PLANE, HEART, ROCKET, WATCH, SCALE, ...REBUILT];

/** Slugs of the rebuilt reels: the catalog drops its template version of each. */
export const POLISHED: string[] = REBUILT.map((r) => r.slug);
