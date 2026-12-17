import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEMES,
  STYLE_FAMILIES,
  STYLE_WORDS,
  TONES,
  TONE_NAMES,
  themeTokensPatch,
  toneIssues,
  lensFieldOfView,
  parseProject,
  projectJsonSchema,
  styleWordIssues,
  themeSetsMotion,
} from '../src/index';

/** Creative direction as numbers (#311, D-158): brief colour temperature, lens, pace, and the style-word check. */

const manifest = (brief: Record<string, unknown>, scenes = [3, 3, 3]) => ({
  schemaVersion: '0.2',
  projectId: 'direction',
  title: 'Direction',
  brief,
  output: { width: 320, height: 320, fps: 30, format: 'mp4' },
  scenes: scenes.map((s, i) => ({ id: `s${i}`, engine: 'html', template: 'html-title', durationSeconds: s, props: { headline: `Scene ${i}` } })),
});

const issues = (input: unknown) => {
  const r = parseProject(input);
  return r.ok ? [] : r.issues;
};
const warnings = (input: unknown) => {
  const r = parseProject(input);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.warnings;
};

describe('brief direction fields', () => {
  it('DIR-01 take colour temperature in kelvin, lens in mm and pace as numbers, with ranges', () => {
    const ok = parseProject(manifest({ colorTemperatureK: 3200, lensMm: 35, pace: { bpm: 120, beatOffsetFrames: 0, shotSeconds: 3 }, strictStyle: true }));
    expect(ok.ok).toBe(true);
    expect(issues(manifest({ colorTemperatureK: 900 })).map((i) => i.path)).toEqual(['brief.colorTemperatureK']);
    expect(issues(manifest({ colorTemperatureK: 5600.5 })).map((i) => i.path)).toEqual(['brief.colorTemperatureK']);
    expect(issues(manifest({ lensMm: 4 })).map((i) => i.path)).toEqual(['brief.lensMm']);
    expect(issues(manifest({ pace: { bpm: 300 } })).map((i) => i.path)).toEqual(['brief.pace.bpm']);
    expect(issues(manifest({ pace: { shotSeconds: 0.1 } })).map((i) => i.path)).toEqual(['brief.pace.shotSeconds']);
    expect(issues(manifest({ pace: { tempo: 'fast' } })).map((i) => i.path)).toEqual(['brief.pace']);
    expect(issues(manifest({ colorTemperatureK: 'warm' })).map((i) => i.path)).toEqual(['brief.colorTemperatureK']);
  });

  it('DIR-02 are described in the manifest JSON Schema agents read', () => {
    const brief = (projectJsonSchema() as any).properties.brief.properties;
    expect(brief.colorTemperatureK).toMatchObject({ type: 'integer', minimum: 1000, maximum: 12000 });
    expect(brief.colorTemperatureK.description).toMatch(/kelvin.*renderer applies no grade/);
    expect(brief.lensMm).toMatchObject({ type: 'number', minimum: 8, maximum: 800 });
    expect(Object.keys(brief.pace.properties)).toEqual(['bpm', 'beatOffsetFrames', 'shotSeconds']);
    expect(brief.style.description).toMatch(/backed by a number/);
  });

  it('DIR-03 lensFieldOfView gives the full-frame angles (50 mm: 39.6 x 27.0 degrees, 46.8 diagonal)', () => {
    const fov = lensFieldOfView(50);
    expect(fov.horizontalDeg).toBeCloseTo(39.6, 1);
    expect(fov.verticalDeg).toBeCloseTo(26.99, 1);
    expect(fov.diagonalDeg).toBeCloseTo(46.79, 1);
    expect(lensFieldOfView(24).horizontalDeg).toBeCloseTo(73.74, 1);
    expect(() => lensFieldOfView(0)).toThrow(RangeError);
  });
});

describe('pace warnings', () => {
  it('DIR-10 warn at a cut off the beat grid of brief.pace.bpm, with the nearest beat', () => {
    // 120 BPM at 30 fps: a beat every 15 frames. Scenes of 30, 47 and 30 frames: cuts at 30 (on) and 77 (2 off 75).
    const m = manifest({ pace: { bpm: 120 } });
    m.scenes = [30, 47, 30].map((f, i) => ({ id: `s${i}`, engine: 'html', template: 'html-title', durationFrames: f, props: { headline: 'x' } })) as any;
    const w = warnings(m).filter((x) => x.path.startsWith('scenes.'));
    expect(w).toEqual([{ path: 'scenes.2', message: expect.stringMatching(/scene "s2" starts at frame 77, 2\.0 frames off the beat \(brief\.pace: 120 BPM at 30 fps, a beat every 15 frames from frame 0\); the nearest beat is frame 75/) }]);
    // The same cuts with beat 0 at frame 2: 77 is on the beat, 30 is 2 off 32.
    const shifted = { ...m, brief: { pace: { bpm: 120, beatOffsetFrames: 2 } } };
    expect(warnings(shifted).filter((x) => x.path.startsWith('scenes.')).map((x) => x.path)).toEqual(['scenes.1']);
    // A fractional grid (128 BPM: 14.0625 frames a beat; cuts at 42 and 84 against beats at 42.19 and 84.38) allows rounding.
    const fractional = manifest({ pace: { bpm: 128 } });
    fractional.scenes = [42, 42, 42].map((f, i) => ({ id: `s${i}`, engine: 'html', template: 'html-title', durationFrames: f, props: { headline: 'x' } })) as any;
    expect(warnings(fractional).filter((x) => x.path.startsWith('scenes.'))).toEqual([]);
  });

  it('DIR-11 warn when the scenes average more than 25 % away from brief.pace.shotSeconds', () => {
    expect(warnings(manifest({ pace: { shotSeconds: 3 } }, [3, 3, 3])).filter((x) => x.path === 'brief.pace.shotSeconds')).toEqual([]);
    expect(warnings(manifest({ pace: { shotSeconds: 3 } }, [3.5, 3.5, 3.5])).filter((x) => x.path === 'brief.pace.shotSeconds')).toEqual([]);
    expect(warnings(manifest({ pace: { shotSeconds: 2 } }, [3, 3, 3])).filter((x) => x.path === 'brief.pace.shotSeconds')).toEqual([
      { path: 'brief.pace.shotSeconds', message: 'the scenes average 3.00s (3 over 9.0s) but brief.pace.shotSeconds is 2s: split or shorten scenes, or change the number' },
    ]);
    expect(warnings(manifest({ pace: { shotSeconds: 6 } }, [3, 3, 3])).find((x) => x.path === 'brief.pace.shotSeconds')?.message).toMatch(/merge or lengthen scenes/);
  });
});

describe('style words', () => {
  it('DIR-20 a word no number backs is reported once, at brief.style, with the field to set', () => {
    const r = styleWordIssues({ style: 'Warm, CINEMATIC and snappy; warm again. Fast-paced.' }, { themeMotion: false });
    expect(r.map((x) => x.word)).toEqual(['warm', 'cinematic', 'snappy', 'fast']);
    expect(r.every((x) => x.path === 'brief.style')).toBe(true);
    expect(r[0]!.message).toBe('style word "warm" is not backed by a number: set brief.colorTemperatureK in kelvin (3200 warm, 5600 daylight, 7500 cool)');
    expect(r[1]!.message).toMatch(/set brief\.lensMm, .* or brief\.colorTemperatureK/);
    expect(r[2]!.message).toMatch(/motion\.ease .*motion\.spring \{ dampingRatio, frequency \} or motionSpeed/);
    expect(r[3]!.message).toMatch(/brief\.pace\.bpm .* or brief\.pace\.shotSeconds/);
  });

  it('DIR-21 a number of one of the word\'s families resolves it', () => {
    const style = 'warm cinematic snappy fast epic';
    expect(styleWordIssues({ style, colorTemperatureK: 3200 }, { themeMotion: false }).map((x) => x.word)).toEqual(['snappy', 'fast', 'epic']);
    expect(styleWordIssues({ style, lensMm: 35 }, { themeMotion: true }).map((x) => x.word)).toEqual(['warm', 'fast']);
    expect(styleWordIssues({ style, colorTemperatureK: 3200, pace: { shotSeconds: 2 } }, { themeMotion: true })).toEqual([]);
    expect(styleWordIssues({ style: 'warm', pace: { beatOffsetFrames: 3 } }, { themeMotion: true }).map((x) => x.word)).toEqual(['warm']);
  });

  it('DIR-22 only whole words of the list: no false positives on other words or other fields', () => {
    expect(styleWordIssues({ style: 'warmth, coolant, breakfast, slowly, calmer; a product demo for developers' }, { themeMotion: false })).toEqual([]);
    expect(styleWordIssues({ style: 'constructor toString hasOwnProperty' }, { themeMotion: false })).toEqual([]);
    expect(styleWordIssues(undefined, { themeMotion: false })).toEqual([]);
    // Copy is never checked: a headline that says "warm" is not a style field.
    const m = manifest({ goal: 'a warm, fast welcome', title: 'Snappy' });
    m.scenes[0]!.props.headline = 'Warm and cinematic';
    expect(warnings(m).filter((w) => /style word/.test(w.message))).toEqual([]);
  });

  it('DIR-23 the word list is short and every word names a family with a hint', () => {
    const words = Object.keys(STYLE_WORDS);
    expect(words.length).toBeLessThanOrEqual(20);
    for (const w of words) {
      expect(w).toMatch(/^[a-z]+$/);
      for (const f of STYLE_WORDS[w]!) expect(STYLE_FAMILIES[f].hint.length).toBeGreaterThan(10);
    }
  });

  it('DIR-24 themeSetsMotion: an easing or spring token, or a speed other than 1', () => {
    expect(themeSetsMotion(BUILTIN_THEMES.find((t) => t.id === 'default')!.tokens)).toBe(false);
    expect(themeSetsMotion(BUILTIN_THEMES.find((t) => t.id === 'midnight')!.tokens)).toBe(true);
    expect(themeSetsMotion({ motionSpeed: 1, motion: { ease: 'out-expo' } })).toBe(true);
    expect(themeSetsMotion({ motionSpeed: 1, motion: { spring: { dampingRatio: 1, frequency: 2 } } })).toBe(true);
    expect(themeSetsMotion({ motionSpeed: 1, motion: {} })).toBe(false);
    expect(themeSetsMotion(undefined)).toBe(false);
  });
});

describe('brief.tone (#972)', () => {
  it('DIR-30 takes one of three tones; another word is refused with the tones and their numbers', () => {
    expect(TONE_NAMES).toEqual(['calm', 'friendly', 'energetic']);
    expect(issues(manifest({ tone: 'energetic' }))).toEqual([]);
    const [bad] = issues(manifest({ tone: 'calm and trustworthy' }));
    expect(bad!.path).toBe('brief.tone');
    expect(bad!.message).toContain('brief.tone is one of calm, friendly, energetic');
    expect(bad!.message).toContain('energetic: theme motionSpeed 1.5, motion.ease "out-expo"');
    expect(bad!.message).toContain('brief.style');
    expect(JSON.stringify(projectJsonSchema())).toContain('The tone, one of calm, friendly, energetic');
  });

  it('DIR-31 every preset is a valid theme patch and pace: the numbers an agent copies are accepted', () => {
    for (const t of TONE_NAMES) {
      const p = TONES[t];
      expect(themeTokensPatch.safeParse({ motionSpeed: p.motionSpeed, motion: { ease: p.ease, spring: p.spring } }).success, t).toBe(true);
      expect(issues(manifest({ tone: t, pace: { shotSeconds: p.shotSeconds } })), t).toEqual([]);
    }
    // Calm is slower than the templates' own speed, energetic faster, with shorter shots.
    expect(TONES.calm.motionSpeed).toBeLessThan(1);
    expect(TONES.energetic.motionSpeed).toBeGreaterThan(TONES.friendly.motionSpeed);
    expect(TONES.energetic.shotSeconds).toBeLessThan(TONES.friendly.shotSeconds);
    expect(TONES.friendly.shotSeconds).toBeLessThan(TONES.calm.shotSeconds);
  });

  it('DIR-32 a tone without its numbers is reported with the preset; a theme speed against it is reported', () => {
    expect(toneIssues({}, { themeMotion: false, motionSpeed: 1 })).toEqual([]);
    const [none] = toneIssues({ tone: 'energetic' }, { themeMotion: false, motionSpeed: 1 });
    expect(none).toEqual({
      path: 'brief.tone',
      message: 'tone "energetic" is not backed by the theme\'s motion numbers or brief.pace: set theme motionSpeed 1.5, motion.ease "out-expo", motion.spring { dampingRatio: 0.6, frequency: 3 } and brief.pace.shotSeconds 2 (cuts, or pushes of 0.2 s), or numbers of your own',
    });
    expect(toneIssues({ tone: 'calm', pace: { shotSeconds: 5 } }, { themeMotion: false, motionSpeed: 1 })[0]!.message).toMatch(/not backed by the theme's motion numbers: set/);
    expect(toneIssues({ tone: 'calm', pace: { shotSeconds: 5 } }, { themeMotion: true, motionSpeed: 0.8 })).toEqual([]);
    // Energetic on a slowed theme (the built-in midnight is 0.9), calm on a sped-up one.
    expect(toneIssues({ tone: 'energetic', pace: { bpm: 128 } }, { themeMotion: true, motionSpeed: 0.9 })).toEqual([
      { path: 'brief.tone', message: 'tone "energetic" but the theme\'s motionSpeed is 0.9, which makes motion slower than the templates\' own: the energetic preset is 1.5' },
    ]);
    expect(toneIssues({ tone: 'calm', pace: { shotSeconds: 5 } }, { themeMotion: true, motionSpeed: 1.3 })[0]!.message).toContain('faster');
  });
});
