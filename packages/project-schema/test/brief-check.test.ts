import { describe, expect, it } from 'vitest';
import { BRIEF_ESSENTIALS, BRIEF_QUESTION_IDS, briefAnswers, briefAnswersPatch, briefCheck, briefDraft, hasAspect, parseProject, type BriefDraft } from '../src/index';

/**
 * Brief check (#297): missing, ambiguous and assumed brief fields as ranked questions. Video is not always
 * vertical: every size is checked the same way, and a size nobody chose is asked about whatever its shape.
 */

/** A brief nothing is open in (output 1920x1080 for YouTube, 3 x 5 s scenes, captions burned in English, a voice that fits). */
const complete = (): BriefDraft => ({
  brief: {
    goal: 'Viewers book a demo after watching',
    audience: 'Operations leads at logistics companies',
    platform: 'youtube',
    targetSeconds: 15,
    language: 'en',
    cta: 'Book a demo at example.com',
    tone: 'calm',
    answered: { content: 'none', music: 'none' },
  },
  output: { width: 1920, height: 1080 },
  theme: 'midnight',
  captions: { mode: 'burned' },
  audio: { voice: { text: 'Three short sentences about the product. They fit the length easily.' }, music: null },
  scenes: [{ durationSeconds: 5 }, { durationSeconds: 5 }, { durationSeconds: 5 }],
});
const ids = (d: BriefDraft, opts = {}) => briefCheck(d, opts).questions.map((q) => q.id);
const q = (d: BriefDraft, id: string) => briefCheck(d).questions.find((x) => x.id === id);
const withBrief = (patch: Record<string, unknown>, rest: Partial<BriefDraft> = {}): BriefDraft => ({ ...complete(), ...rest, brief: { ...complete().brief, ...patch } as BriefDraft['brief'] });

describe('brief_check questions (#297)', () => {
  it('BRF-01 a complete brief has no questions; an empty draft asks every essential, required ones first', () => {
    expect(briefCheck(complete())).toEqual({ complete: true, questions: [], required: [], assumed: [], answered: ['content', 'music'] });
    const empty = briefCheck({});
    expect(empty.complete).toBe(false);
    expect(empty.questions.map((x) => x.id)).toEqual(['platform', 'size', 'goal', 'audience', 'length', 'cta', 'style', 'brand', 'captions', 'voice', 'language', 'music', 'content']);
    expect(empty.required).toEqual(['platform', 'size', 'goal', 'audience', 'length']);
    expect(empty.questions.map((x) => x.rank)).toEqual(empty.questions.map((_, i) => i + 1));
    // Every question belongs to an essential and has a field, a reason and options.
    for (const x of empty.questions) {
      expect(BRIEF_ESSENTIALS.map((e) => e.id)).toContain(x.essential);
      expect(x.field.length && x.why.length && x.question.length).toBeGreaterThan(0);
      expect(x.options.length).toBeGreaterThan(0);
    }
    // No size is assumed for a draft without one: the size question has no default unless a platform implies it.
    expect(empty.questions.find((x) => x.id === 'size')).toMatchObject({ kind: 'missing', default: null });
    expect(q({ brief: { platform: 'linkedin' } }, 'size')).toMatchObject({ kind: 'missing', default: '1080x1080' });
  });

  it.each([
    ['goal', { goal: undefined }, 'brief.goal'],
    ['audience', { audience: undefined }, 'brief.audience'],
    ['platform', { platform: undefined }, 'brief.platform'],
    ['length', { targetSeconds: undefined }, 'brief.targetSeconds'],
    ['cta', { cta: undefined }, 'brief.cta'],
    ['style', { tone: undefined }, 'brief.tone'],
  ])('BRF-02 a missing %s is asked at %s', (id, patch, field) => {
    const r = briefCheck(withBrief(patch));
    expect(r.questions.map((x) => x.id)).toContain(id);
    expect(r.questions.find((x) => x.id === id)!.field).toBe(field);
  });

  it.each<[string, number, number, string | undefined, string[]]>([
    // [case, width, height, platform, questions about the size]
    ['16:9 for youtube', 1920, 1080, 'youtube', []],
    ['9:16 for tiktok', 1080, 1920, 'tiktok', []],
    ['4:5 for instagram-feed', 1080, 1350, 'instagram-feed', []],
    ['1:1 for linkedin', 1080, 1080, 'linkedin', []],
    ['4K 16:9 for youtube', 3840, 2160, 'youtube', []],
    ['9:16 for youtube', 1080, 1920, 'youtube', ['size-platform']],
    ['16:9 for tiktok', 1920, 1080, 'tiktok', ['size-platform']],
    ['1:1 for instagram-reels', 1080, 1080, 'Instagram-Reels', ['size-platform']],
    ['21:9 on a website', 2560, 1080, 'web', []],
    ['any size for an unknown platform', 1234, 568, 'our-kiosk', []],
    ['16:9 with no platform', 1920, 1080, undefined, ['platform', 'size']],
    ['9:16 with no platform', 1080, 1920, undefined, ['platform', 'size']],
    ['1:1 with no platform', 1080, 1080, undefined, ['platform', 'size']],
  ])('BRF-03 size %s', (_name, width, height, platform, expected) => {
    const d = withBrief({ platform }, { output: { width, height } });
    expect(ids(d).filter((x) => x === 'size' || x === 'size-platform' || x === 'platform')).toEqual(expected);
  });

  it('BRF-04 a size with no platform is flagged as assumed, with the size it found; a conflict names both sides', () => {
    const square = q(withBrief({ platform: undefined }, { output: { width: 1080, height: 1080 } }), 'size')!;
    expect(square).toMatchObject({ kind: 'assumed', required: true, current: '1080x1080', default: '1080x1080' });
    expect(briefCheck(withBrief({ platform: undefined }, { output: { width: 1080, height: 1080 } })).assumed).toContain('size');
    // The platform suggestion follows the stated size, never a vertical default.
    expect(q(withBrief({ platform: undefined }, { output: { width: 1920, height: 1080 } }), 'platform')!.default).toBe('youtube');
    const c = q(withBrief({ platform: 'youtube' }, { output: { width: 1080, height: 1920 } }), 'size-platform')!;
    expect(c).toMatchObject({ kind: 'ambiguous', impact: 'high', rank: 1, field: 'output', default: '1920x1080' });
    expect(c.question).toMatch(/1080x1920 \(9:16\).*youtube usually takes 16:9/);
    expect(c.options.map((o) => o.value)).toEqual(['1920x1080', 'keep', 'variant']);
  });

  it('BRF-05 variants: one at the platform\'s size settles the conflict; a variant with its own platform is checked on its own', () => {
    const vertical = withBrief({ platform: 'youtube' }, { output: { width: 1080, height: 1920 }, variants: [{ id: 'wide', width: 1920, height: 1080 }] });
    expect(ids(vertical)).not.toContain('size-platform');
    const wrong = withBrief({}, { variants: [{ id: 'reel', width: 1920, height: 1080, platform: 'instagram-reels' }] });
    expect(q(wrong, 'size-platform')).toMatchObject({ field: 'variants.reel' });
    expect(q(wrong, 'size-platform')!.question).toMatch(/Variant "reel" is 1920x1080 \(16:9\), but instagram-reels usually takes 9:16/);
  });

  it.each<[string, Partial<BriefDraft>, Record<string, unknown>, string[]]>([
    ['scenes match the length', {}, {}, []],
    ['scenes far from the length', { scenes: [{ durationSeconds: 10 }, { durationSeconds: 10 }] }, {}, ['length-scenes']],
    ['within 10 % is fine', { scenes: [{ durationSeconds: 8 }, { durationSeconds: 8 }] }, {}, []],
    ['frames count at the output fps', { output: { width: 1920, height: 1080, fps: 25 }, scenes: [{ durationFrames: 125 }, { durationFrames: 125 }, { durationFrames: 125 }] }, {}, []],
    ['too many scenes for the length', { scenes: Array.from({ length: 20 }, () => ({ durationSeconds: 0.75 })) }, {}, ['length-scenes']],
    ['a voice-over longer than the video', { audio: { voice: { text: Array(80).fill('word').join(' ') }, music: null } }, {}, ['length-voice']],
    ['word timings measure the voice', { audio: { voice: { words: [{ text: 'hi', start: 0, end: 22 }] }, music: null } }, {}, ['length-voice']],
    ['a voice that fits', { audio: { voice: { words: [{ text: 'hi', start: 0, end: 14 }] }, music: null } }, {}, []],
  ])('BRF-06 length: %s', (_name, rest, patch, expected) => {
    expect(ids(withBrief(patch, rest)).filter((x) => x.startsWith('length'))).toEqual(expected);
  });

  it('BRF-07 the length question offers both sides and the voice question the voice length', () => {
    const scenes = q(withBrief({}, { scenes: [{ durationSeconds: 10 }, { durationSeconds: 10 }] }), 'length-scenes')!;
    expect(scenes.question).toMatch(/scenes add up to 20 s but the brief says 15 s/);
    expect(scenes.options.map((o) => o.value)).toEqual(['15', '20']);
    const voice = q(withBrief({}, { audio: { voice: { text: Array(80).fill('word').join(' ') }, music: null } }), 'length-voice')!;
    expect(voice).toMatchObject({ default: '32', field: 'audio.voice' });
    expect(voice.question).toMatch(/about 32 s \(its text at 150 words a minute\) but the video is 15 s/);
    // No target: the scenes' total is assumed, and asked about.
    expect(q(withBrief({ targetSeconds: undefined }), 'length')).toMatchObject({ kind: 'assumed', current: '15', default: '15' });
  });

  it.each<[string, Partial<BriefDraft>, string | undefined, { required: boolean; impact: string } | null]>([
    ['captions with no language', { captions: { mode: 'burned' }, audio: { voice: null, music: null } }, undefined, { required: true, impact: 'high' }],
    ['a voice with no language', { captions: { mode: 'off' }, audio: { voice: { asset: 'ast-0123456789abcdef' }, music: null } }, undefined, { required: true, impact: 'high' }],
    ['the server default turns captions on', { captions: {}, audio: { voice: null, music: null } }, 'burned', { required: true, impact: 'high' }],
    ['no captions and no voice', { captions: { mode: 'off' }, audio: { voice: null, music: null } }, undefined, { required: false, impact: 'low' }],
    ['captions.language states it', { captions: { mode: 'burned', language: 'de' } }, undefined, null],
  ])('BRF-08 language: %s', (_name, rest, captionsDefaultMode, expected) => {
    const r = briefCheck(withBrief({ language: undefined }, rest), captionsDefaultMode ? { captionsDefaultMode: captionsDefaultMode as 'burned' } : {});
    const lang = r.questions.find((x) => x.id === 'language');
    if (expected === null) expect(lang).toBeUndefined();
    else expect(lang).toMatchObject(expected);
  });

  it('BRF-09 defaults nobody chose are flagged assumed: default theme, captions mode, no voice, no music', () => {
    const r = briefCheck(withBrief({ answered: {} }, { theme: undefined, captions: {}, audio: { voice: null } }), { captionsDefaultMode: 'off' });
    expect(r.assumed).toEqual(['brand', 'captions', 'voice', 'music']);
    expect(r.questions.find((x) => x.id === 'captions')).toMatchObject({ current: 'off', required: false });
    // Assumed defaults are asked, never required: the render is not blocked on them.
    expect(r.required).toEqual([]);
    // A brand kit is a brand choice: the default theme under a kit is not an assumed brand.
    const kit = briefCheck(withBrief({ answered: {} }, { theme: undefined, brandKit: { id: 'bk_acme' }, captions: {}, audio: { voice: null } }), { captionsDefaultMode: 'off' });
    expect(kit.assumed).toEqual(['captions', 'voice', 'music']);
  });

  it('BRF-10 an answered question is not asked again, a conflict included', () => {
    const d = withBrief({ platform: 'youtube', answered: { 'size-platform': 'keep', content: 'none', music: 'none' } }, { output: { width: 1080, height: 1920 } });
    expect(ids(d)).toEqual([]);
    expect(briefCheck(d).answered).toEqual(['size-platform', 'content', 'music']);
  });

  it('BRF-11 answers become a merge patch: every answer recorded, the ones with a field written there', () => {
    const answers = briefAnswers.parse({ size: '1920 x 1080', length: '30 s', captions: 'Burned', style: 'Energetic', language: 'pt-BR', platform: 'youtube', goal: 'Book a demo', audience: 'ops leads', cta: 'none', voice: 'none', brand: 'midnight' });
    const patch = briefAnswersPatch(answers);
    expect(patch).toEqual({
      brief: { answered: answers, targetSeconds: 30, tone: 'energetic', language: 'pt-BR', platform: 'youtube', goal: 'Book a demo', audience: 'ops leads' },
      output: { width: 1920, height: 1080 },
      captions: { mode: 'burned' },
    });
    // Free answers that do not fit a field are only recorded.
    expect(briefAnswersPatch({ size: 'one vertical and one square', length: 'as short as possible' })).toEqual({ brief: { answered: { size: 'one vertical and one square', length: 'as short as possible' } } });
    expect(briefAnswers.safeParse({ nope: 'x' }).success).toBe(false);
    expect(briefAnswers.safeParse({}).success).toBe(false);
    expect(briefAnswers.safeParse({ goal: '' }).success).toBe(false);
  });

  it('BRF-12 the manifest takes brief.cta, brief.answered and brief.strict; a full manifest is a draft', () => {
    const m = {
      schemaVersion: '0.2',
      projectId: 'brief',
      title: 'Brief',
      brief: { cta: 'Visit example.com', strict: true, answered: { voice: 'none', 'size-platform': 'keep' } },
      output: { width: 1080, height: 1350, fps: 30, format: 'mp4' },
      scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Hi' } }],
    };
    const r = parseProject(m);
    expect(r.ok).toBe(true);
    if (r.ok) expect(briefDraft.safeParse(r.project).success).toBe(true);
    expect(parseProject({ ...m, brief: { answered: { 'Not An Id': 'x' } } }).ok).toBe(false);
    expect(parseProject({ ...m, brief: { cta: '' } }).ok).toBe(false);
    expect(briefDraft.safeParse({ brief: { audiance: 'typo' } }).success).toBe(false);
  });

  it('BRF-13 question ids are stable and every one can be answered', () => {
    expect(BRIEF_QUESTION_IDS).toEqual(['size-platform', 'length-scenes', 'length-voice', 'platform', 'size', 'goal', 'audience', 'length', 'language', 'cta', 'style', 'brand', 'captions', 'voice', 'music', 'content']);
    for (const id of BRIEF_QUESTION_IDS) expect(briefAnswers.safeParse({ [id]: 'x' }).success).toBe(true);
    expect(hasAspect(1080, 1350, '4:5')).toBe(true);
    expect(hasAspect(1080, 1920, '16:9')).toBe(false);
  });
});
