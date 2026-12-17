import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CaptionParseError, brief, formatSrt, formatVtt, isSafeRelativePath, normalizeCaptionText, parseCaptions, parseProject, parseSrt, parseVtt, type CaptionCue } from '../src/index';

/**
 * Property and fuzz tests (#289) for the parsers that take untrusted input: the manifest (parseProject), the brief
 * and its direction numbers, project-relative paths (isSafeRelativePath) and SRT / WebVTT captions.
 *
 * A fixed seed and a moderate number of runs keep CI fast and repeatable; on a failure fast-check prints the seed and
 * the counterexample path. Reproduce or search further with FC_SEED=<seed> FC_RUNS=<n> pnpm --filter @renderweld/project-schema test fuzz.
 */
const seed = Number(process.env.FC_SEED ?? 289);
fc.configureGlobal({ seed, numRuns: Number(process.env.FC_RUNS ?? 200) });

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../../examples/${f}`, import.meta.url), 'utf8')) as Record<string, unknown>;
/** A v0.1 manifest (migrated on parse) and a v0.2 one with a brief, captions and many templates. */
const SAMPLES = [load('sample-reel.json'), load('gallery/box-breathing-guide.json')];
const sample = SAMPLES[0]!;

/** JSON values with the hostile strings and numbers mixed in. */
const hostileString = fc.oneof(
  fc.string(),
  fc.constantFrom('', '\u0000', '..', '../../etc/passwd', '__proto__', 'constructor', 'prototype', 'x'.repeat(5000), '\u202e\u2028', '{{x}}', 'NaN', '1e309')
);
const hostileNumber = fc.oneof(fc.double(), fc.integer(), fc.constantFrom(-1, 0, 2 ** 31, Number.MAX_SAFE_INTEGER, 1e308, -1e308));
const hostileJson: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  value: fc.oneof({ depthSize: 'small' }, hostileString, hostileNumber, fc.boolean(), fc.constant(null), fc.array(tie('value'), { maxLength: 4 }), fc.dictionary(fc.oneof(hostileString, fc.constantFrom('__proto__', 'constructor', 'scenes', 'brief', 'render', 'variables')), tie('value'), { maxKeys: 4 })),
})).value;

/** Every path (as keys) to a value inside a JSON document. */
function paths(v: unknown, at: Array<string | number> = []): Array<Array<string | number>> {
  if (v === null || typeof v !== 'object') return [at];
  const kids = Array.isArray(v) ? v.map((x, i) => paths(x, [...at, i])) : Object.entries(v).map(([k, x]) => paths(x, [...at, k]));
  return [at, ...kids.flat()];
}
/** [sample index, path] of every value in the samples. */
const SAMPLE_PATHS = SAMPLES.flatMap((doc, i) => paths(doc).filter((p) => p.length > 0).map((p) => [i, p] as const));
/** A sample with the value at one path replaced (or removed); JSON.parse so a "__proto__" key stays an own key. */
function mutate([which, path]: readonly [number, Array<string | number>], value: unknown, remove: boolean): unknown {
  const doc = structuredClone(SAMPLES[which]) as Record<string | number, unknown>;
  let node = doc;
  for (const k of path.slice(0, -1)) node = node[k] as Record<string | number, unknown>;
  const last = path[path.length - 1]!;
  if (remove) delete node[last];
  else node[last] = value;
  return JSON.parse(JSON.stringify(doc));
}

/** parseProject's contract: never throws, and a refusal lists every issue as { path, message } strings. */
function checkResult(r: ReturnType<typeof parseProject>) {
  if (r.ok) {
    for (const w of r.warnings) expect(typeof w.message).toBe('string');
  } else {
    expect(r.issues.length).toBeGreaterThan(0);
    for (const i of r.issues) {
      expect(typeof i.path).toBe('string');
      expect(typeof i.message).toBe('string');
    }
  }
}

describe('fuzz: parseProject and the manifest schema', () => {
  it('FUZZ-PS-01 never throws for any JSON value, and reports refusals as { path, message } issues', () => {
    fc.assert(fc.property(hostileJson, (input) => {
        checkResult(parseProject(input));
      }));
  });

  it('FUZZ-PS-02 never throws for the sample manifest with any one value replaced or removed', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SAMPLE_PATHS), hostileJson, fc.boolean(), (path, value, remove) => {
        checkResult(parseProject(mutate(path, value, remove)));
      })
    );
  });

  it('FUZZ-PS-03 an accepted manifest round-trips: parsing its own output again gives the same project', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SAMPLE_PATHS), hostileJson, fc.boolean(), (path, value, remove) => {
        const first = parseProject(mutate(path, value, remove));
        if (!first.ok) return;
        const again = parseProject(JSON.parse(JSON.stringify(first.project)));
        expect(again.ok).toBe(true);
        if (again.ok) expect(again.project).toEqual(first.project);
      })
    );
  });

  it('FUZZ-PS-04 the brief and its direction numbers (style, tone, colour temperature, lens, pace) never make the parser throw', () => {
    const briefArb = fc.record(
      {
        title: hostileString,
        style: fc.oneof(hostileString, fc.constantFrom('warm snappy cinematic', 'calm wide energetic punchy', 'WARM'.repeat(500))),
        tone: fc.oneof(fc.constantFrom('calm', 'friendly', 'energetic', 'angry', ''), hostileJson),
        colorTemperatureK: fc.oneof(hostileNumber, hostileJson),
        lensMm: fc.oneof(hostileNumber, hostileJson),
        pace: fc.oneof(fc.record({ bpm: hostileNumber, beatOffsetFrames: hostileNumber, shotSeconds: hostileNumber }, { requiredKeys: [] }), hostileJson),
        targetSeconds: hostileNumber,
      },
      { requiredKeys: [] }
    );
    fc.assert(
      fc.property(briefArb, (b) => {
        expect(brief.safeParse(b).success === true || brief.safeParse(b).success === false).toBe(true);
        for (const doc of SAMPLES) checkResult(parseProject(JSON.parse(JSON.stringify({ ...doc, brief: b }))));
      })
    );
  });
});

describe('fuzz: project-relative paths (isSafeRelativePath)', () => {
  const segment = fc.oneof(fc.constantFrom('..', '.', '', 'a', 'b.mp4', '..%2F', '...', 'C:', 'file:', '\u0000', '\\..'), fc.string({ maxLength: 6 }));
  const pathArb = fc.oneof(
    fc.string(),
    fc.array(segment, { minLength: 1, maxLength: 6 }).map((s) => s.join('/')),
    fc.tuple(fc.constantFrom('/', 'C:/', 'c:\\', 'file://', 'https://x/', '//', '\\\\'), fc.string()).map(([a, b]) => a + b)
  );

  it('FUZZ-PS-05 never accepts a path that escapes its folder, is absolute, has a scheme, a backslash or a NUL', () => {
    fc.assert(
      fc.property(pathArb, (p) => {
        if (!isSafeRelativePath(p)) return;
        const resolved = posix.normalize(posix.join('/work/job', p));
        expect(resolved === '/work/job' || resolved.startsWith('/work/job/')).toBe(true);
        expect(p).not.toMatch(/\0|\\|^\/|^[a-zA-Z][a-zA-Z0-9+.-]*:/);
        expect(p.split('/')).not.toContain('..');
      })
    );
  });

  it('FUZZ-PS-06 every path with a ".." segment is refused, wherever it is', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z0-9._-]{1,8}$/), { maxLength: 4 }), fc.array(fc.stringMatching(/^[a-z0-9._-]{1,8}$/), { maxLength: 4 }), (before, after) => {
        expect(isSafeRelativePath([...before, '..', ...after].join('/'))).toBe(false);
      })
    );
  });
});

describe('fuzz: SRT and WebVTT captions', () => {
  it('FUZZ-PS-07 parsing any text either returns cues or throws a CaptionParseError, never anything else', () => {
    const lines = fc.array(fc.oneof(fc.string(), fc.constantFrom('WEBVTT', '00:00:01,000 --> 00:00:02,000', '00:00:02.000 --> 00:00:01.000', '99999999999999999999:00:00.000 --> 99999999999999999999:00:01.000', '-->', 'NOTE x', '1', '', '<b><i>x</b>', '{\\an8}x', '&amp;lt;')), { maxLength: 12 });
    fc.assert(
      fc.property(lines, fc.constantFrom('\n', '\r\n', '\r'), fc.constantFrom(undefined, 'srt' as const, 'vtt' as const), (ls, eol, format) => {
        const text = ls.join(eol);
        for (const parse of [() => parseCaptions(text, format), () => parseSrt(text), () => parseVtt(`WEBVTT${eol}${eol}${text}`)]) {
          try {
            const cues = parse();
            for (const c of cues) {
              expect(Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start).toBe(true);
              expect(c.text).not.toBe('');
            }
          } catch (e) {
            expect(e).toBeInstanceOf(CaptionParseError);
          }
        }
      })
    );
  });

  /** Cues with millisecond times in order and text the formats can carry (no blank lines, no "-->"). */
  const word = (chars: string) => fc.stringMatching(new RegExp(`^[${chars}]{1,12}$`));
  const cuesArb = (chars: string) =>
    fc.array(fc.tuple(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 1, max: 5000 }), fc.array(word(chars), { minLength: 1, maxLength: 6 })), { minLength: 1, maxLength: 8 }).map((parts) => {
      let t = 0;
      return parts.map(([gap, length, words]): CaptionCue => {
        const start = t + gap;
        t = start + length;
        return { start: start / 1000, end: t / 1000, text: words.join(' ') };
      });
    });
  const same = (a: CaptionCue[], b: CaptionCue[]): void =>
    void expect(b.map((c) => ({ start: Math.round(c.start * 1000), end: Math.round(c.end * 1000), text: normalizeCaptionText(c.text) }))).toEqual(
      a.map((c) => ({ start: Math.round(c.start * 1000), end: Math.round(c.end * 1000), text: c.text }))
    );

  it('FUZZ-PS-08 SRT round-trips: formatSrt then parseSrt gives the same cues', () => {
    fc.assert(fc.property(cuesArb('A-Za-z0-9.,!?\'"'), (cues) => {
        same(cues, parseSrt(formatSrt(cues, 1000)));
      }));
  });

  it('FUZZ-PS-09 WebVTT round-trips, markup characters included: formatVtt escapes what parseVtt unescapes', () => {
    fc.assert(fc.property(cuesArb('A-Za-z0-9.,!?&<>;\'"'), (cues) => {
        same(cues, parseVtt(formatVtt(cues, { maxLineChars: 1000 })));
      }));
  });
});

describe('found by the property tests (#289)', () => {
  it('FUZZ-PS-10 a v0.1 manifest with a frame rate the schema refuses reports output.fps instead of throwing', () => {
    for (const fps of ['x'.repeat(21), { num: 1, den: 0 }]) {
      const r = parseProject({ ...sample, output: { ...(sample.output as object), fps } });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.issues.some((i) => i.path.startsWith('output.fps'))).toBe(true);
    }
  });
});
