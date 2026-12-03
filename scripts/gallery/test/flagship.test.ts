import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { flagshipEntry } from '../src/flagship/entry';
import COUNTS from '../src/flagship/counts.json';
import { FLAGSHIP } from '../src/flagship/index';
import { measureReel } from '../src/flagship/measure';
import { SFX_KINDS, sfxWav } from '../src/sfx';

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));

describe('flagship sound effects and gallery-bar counts', () => {
  it('cues at least 10 sound effects per reel, inside the reel and under the schema limit of 50', () => {
    for (const reel of FLAGSHIP) {
      const { sfx } = flagshipEntry(reel).gallery;
      expect(sfx!.length, reel.slug).toBeGreaterThanOrEqual(10);
      expect(sfx!.length, reel.slug).toBeLessThanOrEqual(50);
      for (const c of sfx!) {
        expect(c.at, reel.slug).toBeGreaterThanOrEqual(0);
        expect(c.at, reel.slug).toBeLessThan(reel.duration);
        expect(SFX_KINDS).toContain(c.kind);
      }
    }
  });

  it('records the four counts the site checks, with soundEffects equal to the cues', () => {
    for (const reel of FLAGSHIP) {
      const { counts, sfx } = flagshipEntry(reel).gallery;
      const measured = (COUNTS as Record<string, { htmlComponents: number; animations: number }>)[reel.slug]!;
      expect(counts, reel.slug).toEqual({ htmlComponents: measured.htmlComponents, animations: measured.animations, soundEffects: sfx!.length, music: true });
    }
  });

  it('makes each effect a short, deterministic 16-bit mono WAV', () => {
    for (const kind of SFX_KINDS) {
      const a = sfxWav(kind);
      expect(a.subarray(0, 4).toString()).toBe('RIFF');
      expect(a.readUInt16LE(22)).toBe(1);
      expect(a.readUInt16LE(34)).toBe(16);
      expect(a.length).toBeLessThan(200_000);
      expect(sfxWav(kind).equals(a)).toBe(true);
    }
  });

  it.skipIf(!hasBrowser)('counts.json matches a fresh measurement of every reel (needs RENDERWELD_CHROMIUM_PATH)', { timeout: 180_000 }, async () => {
    for (const reel of FLAGSHIP) {
      const m = await measureReel(reel, browser);
      const want = (COUNTS as Record<string, { htmlComponents: number; animations: number }>)[reel.slug]!;
      expect({ htmlComponents: m.htmlComponents, animations: m.animations }, reel.slug).toEqual({ htmlComponents: want.htmlComponents, animations: want.animations });
    }
  });
});
