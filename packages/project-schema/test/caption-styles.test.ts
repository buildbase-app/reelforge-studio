import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCuesFromText, buildCuesFromWords, captionStylePatch, checkCaptions, formatVtt, migrate, parseProject, resolveCaptions, vttCueSettings, type CaptionWord } from '../src/index';

/** Caption styles (#397): schema, validation, cue grouping and sidecar cue settings. */

const sampleV01 = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8')) as Record<string, unknown>;
function v02(): any {
  const r = migrate(sampleV01);
  if (!r.ok) throw new Error('sample must migrate');
  return structuredClone(r.manifest) as any;
}
const issues = (m: unknown) => {
  const r = parseProject(m);
  return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
};
const withStyle = (style: unknown) => ({ ...v02(), captions: { mode: 'burned', style } });

/** Fast speech: one word every 0.25 s. */
const words: CaptionWord[] = 'Plan your whole week in one minute with this'.split(' ').map((text, i) => ({ text, start: i * 0.25, end: i * 0.25 + 0.2 }));

describe('caption style schema', () => {
  it('accepts every new field in captions.style and in theme tokens', () => {
    const style = {
      boxRadius: 0.5,
      boxPadding: { x: 0.4, y: 0.2 },
      backgroundOpacity: 0.85,
      highlightStyle: 'box',
      highlightTextColor: '#111111',
      textTransform: 'uppercase',
      entry: 'pop',
      entryMs: 150,
      maxWordsPerCue: 3,
      minCueSeconds: 0.4,
      region: { x: 0.05, y: 0.6, width: 0.9, height: 0.25 },
    };
    expect(issues(withStyle(style))).toEqual([]);
    expect(issues({ ...v02(), theme: { base: 'default', tokens: { captionStyle: style } } })).toEqual([]);
    expect(issues(withStyle({ boxPadding: 0.3 }))).toEqual([]);
  });

  it('refuses impossible values, naming each field', () => {
    const bad = issues(
      withStyle({
        boxRadius: 3,
        boxPadding: { x: -1 },
        entry: 'spin',
        entryMs: 5000,
        maxWordsPerCue: 0,
        minCueSeconds: 0.01,
        region: { x: 0.6, y: 0.2, width: 0.5, height: 0.2 },
      })
    );
    for (const field of ['boxRadius', 'boxPadding', 'entry', 'entryMs', 'maxWordsPerCue', 'minCueSeconds', 'region.width']) {
      expect(bad.some((m) => m.startsWith(`captions.style.${field}`)), `${field} in ${bad.join(' | ')}`).toBe(true);
    }
    expect(bad.find((m) => m.startsWith('captions.style.region.width'))).toContain('x + width must be at most 1');
    expect(issues(withStyle({ region: { x: 0.1, y: 0.9, width: 0.5, height: 0.2 } }))[0]).toMatch(/^captions\.style\.region\.height: y \+ height must be at most 1/);
    expect(issues(withStyle({ region: { x: 0.1, y: 0.1, width: 0.01, height: 0.2 } }))[0]).toMatch(/^captions\.style\.region\.width/);
    expect(issues(withStyle({ region: { x: 0.1, y: 0.1, width: 0.5 } }))[0]).toMatch(/^captions\.style\.region\.height/);
    expect(issues(withStyle({ highlightStyle: 'glow' }))[0]).toMatch(/^captions\.style\.highlightStyle/);
    expect(issues({ ...v02(), theme: { base: 'default', tokens: { captionStyle: { maxWordsPerCue: 13 } } } })[0]).toMatch(/^theme\.tokens\.captionStyle\.maxWordsPerCue/);
  });

  it('cue emphasis must point at words of the cue', () => {
    const m = { ...v02(), captions: { cues: [{ start: 0, end: 1, text: 'Two words', emphasis: [1] }] } };
    expect(issues(m)).toEqual([]);
    m.captions.cues[0]!.emphasis = [2];
    expect(issues(m)[0]).toMatch(/^captions\.cues\.0\.emphasis: emphasis indexes must point at words/);
  });

  it('the update_captions style patch takes null to remove a field and a partial region', () => {
    expect(captionStylePatch.safeParse({ boxRadius: null, region: { y: 0.5 }, entry: 'fade' }).success).toBe(true);
    expect(captionStylePatch.safeParse({ region: null }).success).toBe(true);
    expect(captionStylePatch.safeParse({ boxRadius: 9 }).success).toBe(false);
    expect(captionStylePatch.safeParse({ wobble: true }).success).toBe(false);
  });
});

describe('cue grouping: maxWordsPerCue and minCueSeconds', () => {
  it('without them, fast words make long cues held at least 0.833 s', () => {
    const cues = buildCuesFromWords(words, { maxCharsPerCue: 64, fps: 30 });
    expect(cues).toHaveLength(1);
    expect(cues[0]!.text.split(' ')).toHaveLength(9);
  });

  it('1-3 word cues changing about every 0.5 s', () => {
    const cues = buildCuesFromWords(words, { maxCharsPerCue: 64, fps: 30, maxWords: 2, minSeconds: 0.4 });
    expect(cues.map((c) => c.text)).toEqual(['Plan your', 'whole week', 'in one', 'minute with', 'this']);
    for (const c of cues.slice(0, -1)) expect(c.end - c.start).toBeCloseTo(0.5 - 2 / 30, 2);
    // The quality rule uses the same minimum: no minDuration warning at 0.433 s, reading speed still checked.
    const qa = checkCaptions(cues, { fps: 30, minSeconds: 0.4 });
    expect(qa.issues.filter((i) => i.rule === 'minDuration')).toEqual([]);
    expect(qa.rules.minSeconds).toBe(0.4);
    expect(checkCaptions(cues, { fps: 30 }).issues.some((i) => i.rule === 'minDuration')).toBe(true);
    // One word per cue: still at least minSeconds each, never longer than the words allow.
    const single = buildCuesFromWords(words, { maxCharsPerCue: 64, fps: 30, maxWords: 1, minSeconds: 0.2 });
    expect(single).toHaveLength(9);
    expect(single.every((c) => c.words!.length === 1)).toBe(true);
  });

  it('scene text is grouped the same way', () => {
    const cues = buildCuesFromText('one two three four five six', 0, 3, { maxCharsPerCue: 64, fps: 30, maxWords: 3, minSeconds: 0.5 });
    expect(cues.map((c) => c.text)).toEqual(['one two three', 'four five six']);
  });

  it('resolveCaptions takes them from captions.style over the theme tokens (inline, built-in base, or given)', () => {
    const m = v02();
    m.assets.push({ id: 'voice', uri: 'project://voice.mp3', mediaType: 'audio', license: { name: 'user-provided', redistributable: false } });
    m.audio.voice = { asset: 'voice', startFrame: 0, words };
    m.theme = { base: 'default', tokens: { captionStyle: { maxWordsPerCue: 3, minCueSeconds: 0.5 } } };
    const p = parseProject(m);
    if (!p.ok) throw new Error(JSON.stringify(p.issues));
    const r = resolveCaptions(p.project);
    expect(r.source).toBe('voice');
    expect(r.maxWordsPerCue).toBe(3);
    expect(r.cues.every((c) => c.text.split(' ').length <= 3)).toBe(true);
    expect(r.qa.rules.minSeconds).toBe(0.5);
    const own = resolveCaptions({ ...p.project, captions: { ...p.project.captions, style: { maxWordsPerCue: 1 } } });
    expect(own.cues).toHaveLength(9);
    // A theme made with create_theme reaches it through themeCaptionStyle.
    const stored = resolveCaptions({ ...p.project, theme: 'brand' }, { themeCaptionStyle: { maxWordsPerCue: 2 } });
    expect(stored.cues.every((c) => c.text.split(' ').length <= 2)).toBe(true);
  });
});

describe('WebVTT cue settings', () => {
  it('none for the bottom with no region; line, position and size for a region', () => {
    expect(vttCueSettings('bottom')).toBeUndefined();
    expect(vttCueSettings('top')).toBe('line:0%,start align:center');
    expect(vttCueSettings('bottom', { x: 0.1, y: 0.5, width: 0.4, height: 0.3 })).toBe('line:80%,end position:30%,center size:40% align:center');
    expect(vttCueSettings('center', { x: 0.5, y: 0.1, width: 0.4, height: 0.4 })).toBe('line:30%,center position:70%,center size:40% align:center');
  });

  it('are written after each timing line; the text stays plain', () => {
    const vtt = formatVtt([{ start: 0, end: 1, text: 'Hello there', emphasis: [1] }], { settings: 'line:80%,end align:center' });
    expect(vtt).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:01.000 line:80%,end align:center\nHello there\n');
  });
});
