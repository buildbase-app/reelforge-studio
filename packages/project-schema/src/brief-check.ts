import { z } from 'zod';
import { MAX_OUTPUT_VARIANTS, MAX_PROJECT_SECONDS, MAX_SCENES, fpsValue, type FrameRate } from './common';
import { CAPTION_MODES, captionMode, type CaptionMode } from './captions';
import { TONE_GUIDE, TONE_NAMES } from './direction';
import { brief, MAX_BRIEF_ANSWERS } from './project';

/**
 * Brief check (#297): what a brief leaves open, as questions a producer would ask before building, ranked by how
 * much a wrong guess costs. A pure function of the manifest (or of a draft that is not saved yet): no I/O, no
 * server settings except the caption default it is given. The studio asks; the person decides.
 *
 * - missing: the brief has no value (no audience, no goal, no platform, no length).
 * - ambiguous: values that contradict each other (an aspect ratio the platform does not use, a length the scenes
 *   or the voice-over do not fit, captions or a voice with no language).
 * - assumed: a value is there but nobody chose it (the size with no platform, the default theme, no captions, no
 *   voice, no music). Video is not always vertical: a size is never taken as the person's choice on its own.
 *
 * An answered question (`brief.answered[id]`) is not asked again. `required` questions are the ones a strict brief
 * (`brief.strict`, `validation.briefStrict: fail`) blocks the render on.
 */

/**
 * The essentials of a video brief (#313): what the brief_intake prompt has an agent ask when the request leaves
 * them open, and where each answer goes. brief_check's questions each belong to one of them.
 */
export const BRIEF_ESSENTIALS: ReadonlyArray<{ id: string; question: string; field: string }> = [
  { id: 'goal', question: 'What should a viewer do or remember after watching (the goal and call to action)?', field: 'brief.goal, brief.cta, and the closing scene' },
  { id: 'audience', question: 'Who is it for?', field: 'brief.audience' },
  { id: 'platform', question: 'Where will it be published, at what size and aspect ratio (any size works)? One video or several formats?', field: 'brief.platform, output.width/height, variants' },
  { id: 'length', question: 'How long should it be?', field: 'brief.targetSeconds and the scene durations' },
  { id: 'language', question: 'Which language?', field: 'brief.language' },
  {
    id: 'style',
    question: 'What tone and look? Pick a tone (calm, friendly or energetic) and turn each word into a number: colour temperature in kelvin, lens in mm, pace (beats per minute of the cuts, average shot seconds), easing and spring.',
    field: 'brief.tone (with its numbers: ' + TONE_GUIDE + '), brief.colorTemperatureK, brief.lensMm, brief.pace { bpm, shotSeconds }, the theme\'s motion tokens and motionSpeed; brief.style for notes only',
  },
  {
    id: 'brand',
    question: 'Which brand? If this workspace has a brand kit (list_brand_kits), ask which one to use; otherwise ask for the colours, fonts and logo (upload the files) or an existing theme.',
    field: 'brandKit { id } (it brings theme, logos, fonts, voice, glossary, end card, watermark and rules), or theme (create_theme) and assets (upload_asset)',
  },
  { id: 'captions', question: 'Captions: none, burned into the video, a separate subtitle file, or both?', field: 'captions' },
  { id: 'voice', question: 'A voice-over? If so, whose voice or which provider voice?', field: 'audio.voice (generate_voice, or an uploaded recording)' },
  { id: 'music', question: 'Background music or sound effects? Upload the track, or none.', field: 'audio.music, audio.sfx' },
  { id: 'content', question: 'Are there facts, numbers, product names or images that must appear exactly as given?', field: 'scene props and assets' },
];

/** Every question brief_check can ask, in the order it asks them within one impact level. */
export const BRIEF_QUESTION_IDS = [
  'size-platform',
  'length-scenes',
  'length-voice',
  'platform',
  'size',
  'goal',
  'audience',
  'length',
  'language',
  'cta',
  'style',
  'brand',
  'captions',
  'voice',
  'music',
  'content',
] as const;
export type BriefQuestionId = (typeof BRIEF_QUESTION_IDS)[number];

/**
 * The aspect ratios each known `brief.platform` usually takes (width:height), its usual one first. Starting points
 * for a question, not a platform's published specification: a person who keeps another size answers "keep" and is
 * not asked again. Platforms not listed (web, none, a company site) take any size.
 */
export const PLATFORM_ASPECTS: Readonly<Record<string, readonly string[]>> = {
  tiktok: ['9:16'],
  'instagram-reels': ['9:16'],
  'instagram-stories': ['9:16'],
  'youtube-shorts': ['9:16'],
  'facebook-reels': ['9:16'],
  'facebook-stories': ['9:16'],
  snapchat: ['9:16'],
  youtube: ['16:9'],
  vimeo: ['16:9'],
  broadcast: ['16:9'],
  presentation: ['16:9'],
  'instagram-feed': ['4:5', '1:1'],
  'facebook-feed': ['4:5', '1:1', '16:9'],
  linkedin: ['1:1', '4:5', '16:9', '9:16'],
  x: ['16:9', '1:1'],
};
/** A size for each aspect ratio the questions suggest. */
const ASPECT_SIZE: Readonly<Record<string, string>> = { '9:16': '1080x1920', '16:9': '1920x1080', '1:1': '1080x1080', '4:5': '1080x1350' };
/** A scene shorter than this cannot be read: a length that leaves less per scene is a question. */
export const MIN_SECONDS_PER_SCENE = 1;
/** Speech rate brief_check assumes for a voice-over text with no word timings (150 words a minute). */
export const VOICE_WORDS_PER_SECOND = 2.5;

/**
 * What brief_check reads: a saved manifest, or a draft before create_project (only `brief` is checked strictly, so
 * a typo in it is caught; the rest is read where it is given).
 */
const dim = z.number().int().min(16).max(4096);
export const briefDraft = z
  .object({
    brief: brief.optional(),
    output: z.object({ width: dim.optional(), height: dim.optional() }).loose().optional(),
    variants: z
      .array(z.object({ id: z.string(), width: dim, height: dim, platform: z.string().max(40).optional() }).loose())
      .max(MAX_OUTPUT_VARIANTS)
      .optional(),
    captions: z.object({ mode: captionMode.optional(), language: z.string().max(35).optional() }).loose().optional(),
    audio: z
      .object({
        voice: z
          .object({ text: z.string().max(5000).optional(), asset: z.string().optional(), words: z.array(z.object({ end: z.number() }).loose()).optional() })
          .loose()
          .nullable()
          .optional(),
        music: z.unknown().optional(),
      })
      .loose()
      .optional(),
    theme: z.unknown().optional(),
    brandKit: z.unknown().optional(),
    scenes: z.array(z.object({ durationSeconds: z.number().positive().optional(), durationFrames: z.number().int().positive().optional() }).loose()).max(MAX_SCENES).optional(),
  })
  .loose()
  .describe('A draft before create_project: brief, and where known output { width, height }, variants, captions, audio, theme and scenes. A full manifest works too.');
export type BriefDraft = z.infer<typeof briefDraft>;

export type BriefImpact = 'high' | 'medium' | 'low';
export interface BriefQuestion {
  /** Stable id; the answer is recorded under it in brief.answered. */
  id: BriefQuestionId;
  /** The essential (BRIEF_ESSENTIALS) it belongs to. */
  essential: string;
  /** Where the answer goes. */
  field: string;
  kind: 'missing' | 'ambiguous' | 'assumed';
  impact: BriefImpact;
  /** A strict brief blocks the render while this is open. */
  required: boolean;
  /** 1 is asked first. */
  rank: number;
  question: string;
  why: string;
  options: Array<{ value: string; label: string }>;
  /** What is used if the person says "you decide" (null: only the person can say). */
  default: string | null;
  /** The value in the manifest now, when nobody chose it (kind "assumed"). */
  current?: string;
}
export interface BriefCheckResult {
  /** No required question is open. */
  complete: boolean;
  questions: BriefQuestion[];
  /** Ids of the open required questions. */
  required: string[];
  /** Ids of questions whose current value nobody chose. */
  assumed: string[];
  /** Ids already answered (brief.answered). */
  answered: string[];
}

const IMPACT_ORDER: Record<BriefImpact, number> = { high: 0, medium: 1, low: 2 };
const opt = (value: string, label = value) => ({ value, label });
const reduce = (w: number, h: number): string => {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h);
  return `${w / d}:${h / d}`;
};
const ratioOf = (a: string) => {
  const [w, h] = a.split(':').map(Number);
  return w! / h!;
};
/** Does a w x h frame have this aspect ratio (within 2 %)? */
export function hasAspect(w: number, h: number, aspect: string): boolean {
  return Math.abs(w / h / ratioOf(aspect) - 1) <= 0.02;
}
const aspectsOf = (platform: string | undefined) => (platform ? PLATFORM_ASPECTS[platform.trim().toLowerCase()] : undefined);
const sizeLabel = (w: number, h: number) => `${w}x${h} (${reduce(w, h)})`;
const SIZE_OPTIONS = [opt('1080x1920', '1080x1920 (9:16, vertical)'), opt('1920x1080', '1920x1080 (16:9, landscape)'), opt('1080x1080', '1080x1080 (1:1, square)'), opt('1080x1350', '1080x1350 (4:5, feed)'), opt('3840x2160', '3840x2160 (4K, 16:9)')];

function fpsOf(output: unknown): number {
  const fps = (output as { fps?: unknown } | undefined)?.fps;
  if (typeof fps === 'number' && fps > 0) return fps;
  try {
    return fps ? fpsValue(fps as FrameRate) : 30;
  } catch {
    return 30;
  }
}

/** Seconds of a voice-over: its word timings, else its text at VOICE_WORDS_PER_SECOND (estimated: true). */
export function voiceSeconds(voice: NonNullable<NonNullable<BriefDraft['audio']>['voice']> | undefined): { seconds: number; estimated: boolean } | null {
  if (!voice) return null;
  if (voice.words?.length) return { seconds: Math.max(...voice.words.map((w) => w.end)), estimated: false };
  const words = voice.text?.trim().split(/\s+/).filter(Boolean).length ?? 0;
  return words ? { seconds: words / VOICE_WORDS_PER_SECOND, estimated: true } : null;
}

/**
 * The open questions of a brief, ranked: impact (high, medium, low), then the order of BRIEF_QUESTION_IDS. Pass
 * the server's caption default (captions.defaultMode) so a project without captions.mode is read as it renders.
 */
export function briefCheck(input: BriefDraft, opts: { captionsDefaultMode?: CaptionMode } = {}): BriefCheckResult {
  const b = input.brief ?? {};
  const answered = b.answered ?? {};
  const out: Array<Omit<BriefQuestion, 'rank'>> = [];
  const add = (q: Omit<BriefQuestion, 'rank'>) => {
    if (answered[q.id] === undefined) out.push(q);
  };
  const w = input.output?.width;
  const h = input.output?.height;
  const hasSize = typeof w === 'number' && typeof h === 'number';
  const platform = b.platform?.trim() || undefined;
  const aspects = aspectsOf(platform);
  const fps = fpsOf(input.output);
  const scenes = input.scenes ?? [];
  const sceneSeconds = scenes.reduce((s, x) => s + (x.durationFrames !== undefined ? x.durationFrames / fps : (x.durationSeconds ?? 0)), 0);
  const total = scenes.length ? Math.round(sceneSeconds * 10) / 10 : undefined;
  const target = b.targetSeconds;
  const captionsMode = input.captions?.mode ?? opts.captionsDefaultMode ?? 'off';
  const captionsOn = captionsMode !== 'off';
  const voice = input.audio?.voice ?? null;
  const hasVoice = Boolean(voice && (voice.text || voice.asset || voice.words?.length));
  const usualSize = (a: readonly string[] | undefined) => (a ? ASPECT_SIZE[a[0]!] ?? null : null);

  // Ambiguous: the size against the platform (the output, or a variant meant for it), each variant against its own.
  if (hasSize) {
    const conflicts: Array<{ path: string; size: string; platform: string; aspects: readonly string[] }> = [];
    if (aspects && platform) {
      const forBrief = [{ path: 'output', width: w, height: h }, ...(input.variants ?? []).filter((v) => !v.platform).map((v) => ({ path: `variants.${v.id}`, width: v.width, height: v.height }))];
      if (!forBrief.some((o) => aspects.some((a) => hasAspect(o.width, o.height, a)))) conflicts.push({ path: 'output', size: sizeLabel(w, h), platform, aspects });
    }
    for (const v of input.variants ?? []) {
      const va = aspectsOf(v.platform);
      if (va && !va.some((a) => hasAspect(v.width, v.height, a))) conflicts.push({ path: `variants.${v.id}`, size: sizeLabel(v.width, v.height), platform: v.platform!, aspects: va });
    }
    if (conflicts.length) {
      const first = conflicts[0]!;
      add({
        id: 'size-platform',
        essential: 'platform',
        field: first.path,
        kind: 'ambiguous',
        impact: 'high',
        required: true,
        question: `${conflicts.map((c) => `${c.path === 'output' ? 'The video' : `Variant "${c.path.slice(9)}"`} is ${c.size}, but ${c.platform} usually takes ${c.aspects.join(' or ')}`).join('; ')}. Change the size, add a variant at the platform's size, or keep it?`,
        why: 'A frame the platform does not expect is cropped or letterboxed, and its app buttons cover text placed for another shape.',
        options: [...first.aspects.map((a) => opt(ASPECT_SIZE[a]!, `${ASPECT_SIZE[a]} (${a})`)), opt('keep', `keep ${first.size}`), opt('variant', 'add a variant at the platform\'s size')],
        default: ASPECT_SIZE[first.aspects[0]!] ?? 'keep',
      });
    }
  }
  // Ambiguous: the length against the scenes and the voice-over.
  if (target !== undefined && total !== undefined) {
    const problems: string[] = [];
    if (Math.abs(total - target) > Math.max(1, target * 0.1)) problems.push(`the scenes add up to ${total} s but the brief says ${target} s`);
    if (target / scenes.length < MIN_SECONDS_PER_SCENE) problems.push(`${scenes.length} scenes in ${target} s leaves under ${MIN_SECONDS_PER_SCENE} s a scene, too short to read`);
    if (problems.length) {
      add({
        id: 'length-scenes',
        essential: 'length',
        field: 'brief.targetSeconds',
        kind: 'ambiguous',
        impact: 'high',
        required: true,
        question: `${problems.join('; ')}. Which length is right, and should scenes be cut or merged?`,
        why: 'The length decides how much fits: the scene count, how long each line stays on screen and the platform\'s limits.',
        options: [opt(String(target), `${target} s (the brief; change the scenes)`), opt(String(total), `${total} s (the scenes; change the brief)`)],
        default: String(target),
      });
    }
  }
  const vs = voiceSeconds(voice ?? undefined);
  const against = target ?? total;
  if (vs && against !== undefined && vs.seconds > against + 0.5) {
    const s = Math.ceil(vs.seconds);
    add({
      id: 'length-voice',
      essential: 'length',
      field: 'audio.voice',
      kind: 'ambiguous',
      impact: 'high',
      required: true,
      question: `The voice-over runs about ${s} s${vs.estimated ? ` (its text at ${VOICE_WORDS_PER_SECOND * 60} words a minute)` : ''} but the video is ${against} s. Shorten the script, or make the video ${s} s?`,
      why: 'A voice-over longer than the video is cut off mid-sentence.',
      options: [opt('shorten', 'shorten the script'), opt(String(s), `make the video ${s} s`)],
      default: String(s),
    });
  }

  if (!platform) {
    const guess = hasSize ? Object.entries(PLATFORM_ASPECTS).find(([, a]) => hasAspect(w, h, a[0]!))?.[0] ?? 'web' : null;
    add({
      id: 'platform',
      essential: 'platform',
      field: 'brief.platform',
      kind: 'missing',
      impact: 'high',
      required: true,
      question: 'Where will it be published (for example tiktok, instagram-reels, youtube, linkedin, a website, a presentation)? One place or several?',
      why: 'The platform sets the size, the safe areas under its buttons, the length limits and how loud the audio is.',
      options: ['tiktok', 'instagram-reels', 'youtube-shorts', 'youtube', 'instagram-feed', 'linkedin', 'web', 'presentation'].map((p) => opt(p)),
      default: guess,
    });
  }
  if (!hasSize) {
    add({
      id: 'size',
      essential: 'platform',
      field: 'output',
      kind: 'missing',
      impact: 'high',
      required: true,
      question: 'What size and aspect ratio (any size works: vertical, landscape, square, 4:5, 4K)? Several sizes become variants.',
      why: 'The size decides the layout of every scene; there is no usual aspect ratio.',
      options: SIZE_OPTIONS,
      default: usualSize(aspects),
    });
  } else if (!platform) {
    add({
      id: 'size',
      essential: 'platform',
      field: 'output',
      kind: 'assumed',
      impact: 'high',
      required: true,
      question: `The manifest says ${sizeLabel(w, h)}, but no platform says why. Is that the size you want, or another (or several)?`,
      why: 'A size nobody chose is a guess; a vertical video posted where people watch landscape (or the other way round) is cropped or boxed.',
      options: SIZE_OPTIONS,
      default: `${w}x${h}`,
      current: `${w}x${h}`,
    });
  }
  if (!b.goal?.trim()) {
    add({
      id: 'goal',
      essential: 'goal',
      field: 'brief.goal',
      kind: 'missing',
      impact: 'high',
      required: true,
      question: 'In one sentence: after watching, who will do or remember what?',
      why: 'The goal decides the opening, what to leave out and how the video ends.',
      options: [opt('announce', 'announce a launch or event'), opt('explain', 'explain how something works'), opt('sell', 'sell a product or offer'), opt('recruit', 'recruit or grow a community')],
      default: null,
    });
  }
  if (!b.audience?.trim()) {
    add({
      id: 'audience',
      essential: 'audience',
      field: 'brief.audience',
      kind: 'missing',
      impact: 'high',
      required: true,
      question: 'Who is it for (who they are, what they already know)?',
      why: 'The audience sets the words, the pace, what needs explaining and what would bore them.',
      options: [opt('new customers'), opt('existing customers'), opt('the team or company'), opt('investors or partners')],
      default: null,
    });
  }
  if (target === undefined) {
    add({
      id: 'length',
      essential: 'length',
      field: 'brief.targetSeconds',
      kind: total !== undefined ? 'assumed' : 'missing',
      impact: 'high',
      required: true,
      question: total !== undefined ? `The scenes add up to ${total} s, but no length was asked for. How long should it be?` : 'How long should it be, in seconds?',
      why: 'Length decides how many scenes fit and how long each line can stay on screen; platforms cap it.',
      options: ['6', '15', '30', '60', '90'].map((s) => opt(s, `${s} s`)),
      default: total !== undefined ? String(total) : null,
      ...(total !== undefined ? { current: String(total) } : {}),
    });
  }
  const language = b.language || input.captions?.language;
  if (!language) {
    const spoken = captionsOn || hasVoice;
    add({
      id: 'language',
      essential: 'language',
      field: 'brief.language',
      kind: spoken ? 'ambiguous' : 'missing',
      impact: spoken ? 'high' : 'low',
      required: spoken,
      question: spoken ? `Which language is spoken and captioned (a BCP 47 tag such as en, es, pt-BR)?${captionsOn && !hasVoice ? ' The captions need one.' : ''}` : 'Which language is the on-screen text in (a BCP 47 tag such as en, es, pt-BR)?',
      why: spoken ? 'Captions, speech-to-text and the voice all need the language; a wrong one garbles every line.' : 'The language sets the copy, number formats and line breaks.',
      options: ['en', 'es', 'fr', 'de', 'pt-BR', 'ja'].map((l) => opt(l)),
      default: null,
    });
  }
  if (!b.cta?.trim()) {
    add({
      id: 'cta',
      essential: 'goal',
      field: 'brief.cta',
      kind: 'missing',
      impact: 'medium',
      required: false,
      question: 'What is the one call to action at the end (a link, "book now", "follow"), or none?',
      why: 'Without one the video ends without telling people what to do; with two, they do neither.',
      options: [opt('none'), opt('visit the website'), opt('sign up'), opt('buy now'), opt('follow')],
      default: 'none',
    });
  }
  if (!b.tone && b.colorTemperatureK === undefined && b.lensMm === undefined && !b.pace && !b.style?.trim()) {
    add({
      id: 'style',
      essential: 'style',
      field: 'brief.tone',
      kind: 'missing',
      impact: 'medium',
      required: false,
      question: `What tone: ${TONE_NAMES.join(', ')}, or something else? Each tone stands for numbers (speed, easing, shot length) set from it.`,
      why: 'Without a tone every video gets the same speed and cuts, which is what makes it look generic.',
      options: TONE_NAMES.map((t) => opt(t)),
      default: 'friendly',
    });
  }
  const theme = input.theme;
  if ((theme === undefined || theme === 'default') && !input.brandKit) {
    add({
      id: 'brand',
      essential: 'brand',
      field: 'brandKit',
      kind: 'assumed',
      impact: 'medium',
      required: false,
      question: 'It uses the default theme and no brand kit. Which brand kit (list_brand_kits), or which brand colours, fonts and logo (upload them or name a theme)?',
      why: 'Brand colours, type and logo are what make a video recognisably yours.',
      options: [opt('default', 'the default theme'), opt('midnight', 'the dark "midnight" theme'), opt('kit', 'a brand kit of this workspace'), opt('brand', 'our brand (I will upload the logo, colours and fonts)')],
      default: 'default',
      current: 'default',
    });
  }
  if (input.captions?.mode === undefined) {
    add({
      id: 'captions',
      essential: 'captions',
      field: 'captions.mode',
      kind: 'assumed',
      impact: 'medium',
      required: false,
      question: `Captions: none, burned into the video, a separate subtitle file, or both? (Now: ${captionsMode}, the server default.)`,
      why: 'Most social video is watched muted; captions are also an accessibility requirement in many places.',
      options: CAPTION_MODES.map((m) => opt(m)),
      default: captionsMode,
      current: captionsMode,
    });
  }
  if (!voice) {
    add({
      id: 'voice',
      essential: 'voice',
      field: 'audio.voice',
      kind: 'assumed',
      impact: 'medium',
      required: false,
      question: 'A voice-over? None, a recording you upload, or a synthetic voice (a provider, at a cost)?',
      why: 'A voice changes the script, the length and the captions.',
      options: [opt('none'), opt('recording', 'a recording I upload'), opt('synthetic', 'a synthetic voice (generate_voice; costs)')],
      default: 'none',
      current: 'none',
    });
  }
  if (input.audio?.music === undefined || input.audio.music === null) {
    add({
      id: 'music',
      essential: 'music',
      field: 'audio.music',
      kind: 'assumed',
      impact: 'low',
      required: false,
      question: 'Background music? Upload a track you hold a licence for, or none.',
      why: 'Music sets the pace; an unlicensed track gets the video muted or taken down.',
      options: [opt('none'), opt('upload', 'a licensed track I upload')],
      default: 'none',
      current: 'none',
    });
  }
  add({
    id: 'content',
    essential: 'content',
    field: 'scenes',
    kind: 'missing',
    impact: 'low',
    required: false,
    question: 'Are there facts, numbers, names, quotes or images that must appear exactly as given?',
    why: 'Anything not given is left out rather than invented.',
    options: [opt('none', 'nothing beyond the brief')],
    default: 'none',
  });

  const order = (id: string) => BRIEF_QUESTION_IDS.indexOf(id as BriefQuestionId);
  const questions = out
    .sort((x, y) => IMPACT_ORDER[x.impact] - IMPACT_ORDER[y.impact] || order(x.id) - order(y.id))
    .map((q, i) => ({ ...q, rank: i + 1 }));
  const required = questions.filter((q) => q.required).map((q) => q.id);
  return { complete: required.length === 0, questions, required, assumed: questions.filter((q) => q.kind === 'assumed').map((q) => q.id), answered: Object.keys(answered) };
}

/** brief_check's `answers`: { questionId: answer }. */
export const briefAnswers = z
  .partialRecord(z.enum(BRIEF_QUESTION_IDS), z.string().trim().min(1).max(500))
  .refine((r) => Object.keys(r).length > 0, 'give at least one answer')
  .refine((r) => Object.keys(r).length <= MAX_BRIEF_ANSWERS, `at most ${MAX_BRIEF_ANSWERS} answers`)
  .describe(`Answers the person gave: { questionId: answer }, e.g. { "audience": "first-time home buyers", "size": "1920x1080", "length": "30", "captions": "burned", "voice": "none" }. Ids: ${BRIEF_QUESTION_IDS.join(', ')}. Each is recorded in brief.answered (not asked again) and, where it maps to a field, written there: size "WxH" to output, length seconds to brief.targetSeconds, captions to captions.mode, tone to brief.tone, language, platform, goal, audience and cta to the brief.`);
export type BriefAnswers = Partial<Record<BriefQuestionId, string>>;

const SIZE_RE = /^\s*(\d{2,4})\s*[x×]\s*(\d{2,4})\b/i;
const SECONDS_RE = /^\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds)?\s*$/i;
const LANGUAGE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/**
 * A JSON merge patch (RFC 7396) of the manifest or draft that records the answers: every answer in
 * brief.answered, and the ones that map to a field written there. `id` question ids must be in BRIEF_QUESTION_IDS
 * (briefAnswers checks that).
 */
export function briefAnswersPatch(answers: BriefAnswers): Record<string, unknown> {
  const briefPatch: Record<string, unknown> = { answered: { ...answers } };
  const patch: Record<string, unknown> = { brief: briefPatch };
  const seconds = (v: string) => {
    const m = SECONDS_RE.exec(v);
    const n = m ? Number(m[1]) : NaN;
    return n > 0 && n <= MAX_PROJECT_SECONDS ? n : undefined;
  };
  for (const [id, raw] of Object.entries(answers) as Array<[BriefQuestionId, string]>) {
    const v = raw.trim();
    switch (id) {
      case 'goal':
      case 'audience':
        briefPatch[id] = v;
        break;
      case 'cta':
        if (v.toLowerCase() !== 'none') briefPatch.cta = v.slice(0, 200);
        break;
      case 'platform':
        if (v.length <= 40) briefPatch.platform = v;
        break;
      case 'language':
        if (LANGUAGE_RE.test(v)) briefPatch.language = v;
        break;
      case 'style':
        if ((TONE_NAMES as readonly string[]).includes(v.toLowerCase())) briefPatch.tone = v.toLowerCase();
        break;
      case 'size':
      case 'size-platform': {
        const m = SIZE_RE.exec(v);
        if (m) patch.output = { width: Number(m[1]), height: Number(m[2]) };
        break;
      }
      case 'length':
      case 'length-scenes':
      case 'length-voice': {
        const n = seconds(v);
        if (n !== undefined) briefPatch.targetSeconds = n;
        break;
      }
      case 'captions':
        if ((CAPTION_MODES as readonly string[]).includes(v.toLowerCase())) patch.captions = { mode: v.toLowerCase() };
        break;
      default:
        // brand, voice, music, content: recorded; the agent does the work (create_theme, generate_voice, ...).
        break;
    }
  }
  return patch;
}
