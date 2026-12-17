import { z } from 'zod';
import {
  MAX_OUTPUT_VARIANTS,
  MAX_PROJECT_SECONDS,
  MAX_SCENES,
  assetLicense,
  fpsValue,
  framesToSeconds,
  isSafeRelativePath,
  type FrameRate,
  output,
  outputVariant,
  slugId,
  type OutputSettings,
  type OutputVariant,
} from './common';
import { formatSpecIssues } from './output-formats';
import { projectGlossary } from './glossary';
import {
  BUILTIN_CATALOG,
  MAX_SOURCE_BYTES,
  MIN_SCENE_FRAMES,
  SOURCE_ENGINES,
  SOURCE_SCENE_SECONDS,
  templateDurationLabel,
  type TemplateCatalog,
} from './templates';
import { themeId, themeTokensPatch } from './themes';
import { MAX_CAPTION_LANGUAGES, captionWord, isLanguageTag, projectCaptions, sameLanguage, type CaptionCue } from './captions';
import { audioBusGains, audioToggles, loudnessPreset, musicDucking, musicSfxDucking } from './audio';
import { ASSET_MEDIA_TYPES, assetRefsInMarkup } from './assetRefs';
import { transitionIn, transitionIssues } from './transitions';
import { briefDirectionShape } from './direction';
import { condition, projectVariables } from './variables';
import { brandAssetIds, projectBrandKit } from './brand-kit';

/**
 * Manifest v0.2: the agent-facing contract (docs/AGENT_PLATFORM.md §5).
 * v0.1 files are migrated automatically (migrate.ts); the server always stores
 * and answers in this version.
 */
export const SCHEMA_VERSION = '0.2' as const;

const id = slugId;

/** Content-addressed asset ids created by the server's asset store. */
export const STORE_ASSET_ID = /^ast-[0-9a-f]{16}$/;

/**
 * Where an asset's bytes live:
 * - `asset://ast-<16 hex>`: the server's asset store (upload or imported URL);
 * - `project://<relative/path>`: a file inside the project's `assets/` folder
 *   (what v0.1 `path` values migrate to);
 * - `https://...`: a remote file. It must be imported with add_asset_from_url
 *   (which rewrites it to `asset://`) before rendering; the renderer never
 *   downloads during a render.
 */
export const assetUri = z
  .string()
  .min(1)
  .max(2048)
  .superRefine((u, ctx) => {
    if (u.startsWith('asset://')) {
      if (!STORE_ASSET_ID.test(u.slice('asset://'.length))) {
        ctx.addIssue({ code: 'custom', message: 'asset:// URIs must look like asset://ast-<16 hex digits>' });
      }
    } else if (u.startsWith('project://')) {
      if (!isSafeRelativePath(u.slice('project://'.length))) {
        ctx.addIssue({
          code: 'custom',
          message: 'project:// paths must be relative, use forward slashes and contain no ".." segments',
        });
      }
    } else if (u.startsWith('https://')) {
      try {
        new URL(u);
      } catch {
        ctx.addIssue({ code: 'custom', message: 'not a valid https URL' });
      }
    } else {
      ctx.addIssue({ code: 'custom', message: 'must start with asset://, project:// or https://' });
    }
  });

export const asset = z
  .object({
    id,
    uri: assetUri,
    mediaType: z.enum(ASSET_MEDIA_TYPES),
    /** sha256 of the file, hex. Filled in by the asset store. */
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    contentType: z.string().max(100).optional(),
    bytes: z.number().int().min(0).optional(),
    /** Where the file came from (for imported URLs: the original URL). */
    source: z.string().max(2048).optional(),
    /** Missing license metadata is allowed but produces a warning (FR-052). */
    license: assetLicense.optional(),
  })
  .strict();

/** Documents and data files (#434): kept with the project, never drawn by an engine. */
export const isSourceMedia = (t: string) => t === 'document' || t === 'data';
const SOURCE_NOT_SHOWN = (id: string, t: string) =>
  `asset "${id}" is a ${t} file: sources are kept with the project (list it in \`sources\`), never shown in a scene${t === 'data' ? '; a chart reads it with `dataAsset`' : ''}`;

/** Most sources one project lists. */
export const MAX_PROJECT_SOURCES = 50;

/**
 * A source the reel was made from (#434): a PDF, notes, a spreadsheet of numbers, kept next to the project as an
 * entry of its assets (usually a `document` or `data` asset) with an optional note on what was taken from it.
 */
export const projectSource = z
  .object({
    asset: id.describe("Id of an entry in this manifest's assets, usually a document (PDF, Markdown, text, HTML) or data file (CSV, TSV, JSON)"),
    note: z.string().max(500).optional().describe('What the source is or what was taken from it, e.g. "Q3 report, figures on page 4"'),
  })
  .strict();

export const sceneCaptions = z
  .object({
    /** Caption text for this scene. */
    text: z.string().max(500).optional(),
    /** 'voice' means: derive from the voice track's word timestamps. */
    source: z.enum(['text', 'voice']).default('text'),
  })
  .strict();

/** Quality checks of one scene (#294). */
export const sceneQa = z
  .object({
    /**
     * A deliberate still (a title card, a slide, a held end frame): pictures that freeze or barely move inside this
     * scene are not reported (render.qa.freezeSeconds, render.qa.lowMotionSeconds). Black and flashes still are.
     */
    hold: z.boolean().optional(),
  })
  .strict();

export const scene = z
  .object({
    id,
    engine: id.describe(
      'Engine that renders this scene. Built-in engines: remotion, motion-canvas, html, hyperframes. ' +
        'Only engines installed on the server can render (see get_capabilities).'
    ),
    /** Template id. Optional only for source engines (html, hyperframes) when `html` is given. */
    template: z.string().min(1).max(64).optional(),
    /** Agent-supplied HTML body for the html engine, or a full composition for hyperframes. */
    html: z.string().optional(),
    /** Agent-supplied CSS for the html engine. */
    css: z.string().optional(),
    /**
     * Optional. Scenes play one after another with no gaps or overlaps; when a
     * plan states startFrame it must match that timeline.
     */
    startFrame: z.number().int().min(0).optional(),
    /** Exactly one of durationFrames or durationSeconds. Seconds are rounded to whole frames. */
    durationFrames: z.number().int().positive().optional(),
    durationSeconds: z.number().positive().max(MAX_PROJECT_SECONDS).optional(),
    props: z.record(z.string(), z.unknown()).default({}),
    assets: z.array(id).default([]),
    /** How the picture changes from the previous scene (#119, transitions.ts); unset: a cut. The timeline does not change. */
    transitionIn: transitionIn.optional(),
    captions: sceneCaptions.optional(),
    /** Quality checks of this scene (#294): { hold: true } for a deliberate still. */
    qa: sceneQa.optional(),
    /** Free text for the agent or a human reviewer; ignored by renderers. */
    notes: z.string().max(2000).optional(),
    /** Templates only (#308): the scene is left out unless the condition holds. */
    if: condition.optional().describe('Templates only (a manifest with variables): leave the scene out unless this holds: "name" (set, not false, 0 or ""), "!name", or { "var": "name", "equals": value } / { "var", "notEquals" }. Any other object of a template may have if too.'),
    /** Templates only (#308): one scene per item of this list variable. */
    repeat: z.string().max(40).optional().describe('Templates only: one scene per item of this list variable; inside it {{item.<field>}} and {{index}} (from 1); the id becomes <id>-<index> unless it has a placeholder.'),
  })
  .strict();

export const voiceTrack = z
  .object({
    /** An audio asset (e.g. created by generate_voice). Required before rendering. */
    asset: id.optional(),
    /** Provider that generated or will generate the voice, e.g. "elevenlabs". */
    provider: z.string().min(1).max(64).optional(),
    text: z.string().max(5000).optional(),
    voiceId: z.string().min(1).max(128).optional(),
    volume: z.number().min(0).max(2).default(1),
    /** Frame at which the voice starts. */
    startFrame: z.number().int().min(0).default(0),
    /** Word timings relative to the voice start (stored by generate_voice); captions are built from them. */
    words: z.array(captionWord).max(5000).optional(),
  })
  .strict();

export const musicTrack = z
  .object({
    asset: id,
    /** Level relative to full scale, 0..1. */
    volume: z.number().min(0).max(1).default(0.8),
    /** Lower the music under the voice: true (defaults), false, or { depthDb, attackMs, releaseMs, thresholdDb }. */
    ducking: musicDucking.default(false),
    /** Lower the music under sound effects: true (defaults), false, or { depthDb, attackMs, releaseMs }; unset: the server's render.audio.sfxDuckingDb. */
    sfxDucking: musicSfxDucking.optional(),
    /** Fade-in at the start of the video, seconds (unset: 0.25). */
    fadeInSeconds: z.number().min(0).max(10).optional(),
    fadeOutSeconds: z.number().min(0).max(10).default(1),
  })
  .strict();

export const sfxCue = z
  .object({
    asset: id,
    atFrame: z.number().int().min(0),
    volume: z.number().min(0).max(2).default(1),
  })
  .strict();

export const audio = z
  .object({
    voice: voiceTrack.nullable().default(null),
    music: musicTrack.nullable().default(null),
    sfx: z.array(sfxCue).max(50).default([]),
    /** Loudness preset of the finished video (unset: the server's render.audio.loudness). */
    loudness: loudnessPreset.optional(),
    /** Master mute: a silent track (or none, per render.audio.mutedTrack). */
    mute: z.boolean().optional(),
    /** Buses on or off (unset: on). */
    enabled: audioToggles.optional(),
    /** Per-bus gain in dB (unset: 0). */
    gainDb: audioBusGains.optional(),
  })
  .strict();

/** Ids of brief_check questions (#297): lower-case words joined by hyphens. */
export const BRIEF_QUESTION_ID = /^[a-z][a-z0-9-]{0,39}$/;
/** Most answers one brief records. */
export const MAX_BRIEF_ANSWERS = 40;
export const briefAnswered = z
  .record(z.string().regex(BRIEF_QUESTION_ID, 'a brief_check question id, e.g. "audience" or "size-platform"'), z.string().min(1).max(500))
  .refine((r) => Object.keys(r).length <= MAX_BRIEF_ANSWERS, `at most ${MAX_BRIEF_ANSWERS} answers`)
  .describe('Questions of brief_check the person answered: { questionId: answer }, e.g. { "size": "1920x1080", "voice": "none" }. brief_check does not ask an answered question again; brief_check { answers } writes it.');

export const brief = z
  .object({
    title: z.string().max(200).optional(),
    goal: z.string().max(2000).optional(),
    audience: z.string().max(500).optional(),
    /** Notes on the look. Style words in it ("warm", "snappy", STYLE_WORDS) must be backed by a number (D-158). */
    style: z
      .string()
      .max(500)
      .optional()
      .describe('Notes on the look. A style word such as "warm", "cinematic" or "snappy" must be backed by a number (colorTemperatureK, lensMm, pace, or the theme\'s motion tokens): validate_project warns, or refuses in strict mode.'),
    /** BCP 47 language tag, e.g. "en", "pt-BR". */
    language: z.string().min(2).max(35).optional(),
    targetSeconds: z.number().positive().max(MAX_PROJECT_SECONDS).optional(),
    /** e.g. "instagram-reels", "tiktok", "youtube-shorts". */
    platform: z.string().max(40).optional(),
    /** The one thing a viewer should do at the end (#297), e.g. "Book a table at bakery.example". */
    cta: z.string().min(1).max(200).optional().describe('The call to action: the one thing a viewer should do at the end, e.g. "Book a table at bakery.example". brief_check asks for it.'),
    /** Questions of brief_check the person answered (#297, brief-check.ts): question id -> the answer, as given. */
    answered: briefAnswered.optional(),
    /** true: render_project refuses while brief_check has required questions open (#297; the server-wide switch is validation.briefStrict). */
    strict: z
      .boolean()
      .optional()
      .describe('true: render_project refuses with brief_incomplete while brief_check has required questions open (goal, audience, platform, size, length; language with captions or a voice). The server-wide switch is validation.briefStrict.'),
    /** Direction as numbers (#311, direction.ts): colorTemperatureK, lensMm, pace, strictStyle. */
    ...briefDirectionShape,
  })
  .strict();

export const projectTheme = z.union([
  themeId.describe('Id of a theme (built-in "default" or "midnight", or one created with create_theme)'),
  z
    .object({
      base: themeId.default('default'),
      tokens: themeTokensPatch,
    })
    .strict()
    .describe('Inline tokens applied on top of a base theme'),
]);

export const renderSettings = z
  .object({
    /** Render backend id; "local" renders in the server process. */
    backend: z.string().min(1).max(64).default('local'),
  })
  .strict();

const projectShape = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    projectId: id,
    title: z.string().min(1).max(120),
    brief: brief.optional(),
    theme: projectTheme.default('default'),
    /** The workspace's brand kit (#296, brand-kit.ts): theme tokens, logos, fonts, voice and rules. */
    brandKit: projectBrandKit.optional(),
    output,
    /**
     * Optional extra formats (#287): render_project renders one video per
     * variant (each its own job and render, grouped by a batch id) instead of
     * one at `output`. Variants share output.fps; format, codec and alpha
     * may be overridden per variant (#302).
     */
    variants: z.array(outputVariant).min(1).max(MAX_OUTPUT_VARIANTS).optional(),
    render: renderSettings.default({ backend: 'local' }),
    audio: audio.default({ voice: null, music: null, sfx: [] }),
    captions: projectCaptions.default({ enabled: false }),
    /** Exact spellings for captions and speech-to-text, pronunciations for the voice (#486, docs/CAPTIONS.md#glossary). */
    glossary: projectGlossary.optional(),
    assets: z.array(asset).default([]),
    /** What the reel was made from (#434): documents and data files in `assets`, each with an optional note. */
    sources: z.array(projectSource).max(MAX_PROJECT_SOURCES).optional(),
    scenes: z.array(scene).min(1).max(MAX_SCENES),
    /** Makes the manifest a template (#308, variables.ts): resolved into a plain manifest before it is validated or rendered. */
    variables: projectVariables.optional(),
  })
  .strict();

type Shape = z.infer<typeof projectShape>;

function utf8Bytes(s: string | undefined): number {
  return s ? new TextEncoder().encode(s).length : 0;
}

/** Frames a scene occupies (seconds are rounded to the nearest frame). */
export function sceneFrames(s: { durationFrames?: number; durationSeconds?: number }, fps: FrameRate | number): number {
  if (s.durationFrames !== undefined) return s.durationFrames;
  return Math.max(1, Math.round((s.durationSeconds ?? 0) * fpsValue(fps)));
}

/** Cross-field rules. The catalog decides which engines and templates exist. */
function checkProject(p: Shape, ctx: z.RefinementCtx, catalog: TemplateCatalog) {
  const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });

  const assetById = new Map<string, Shape['assets'][number]>();
  p.assets.forEach((a, i) => {
    if (assetById.has(a.id)) add(['assets', i, 'id'], `duplicate asset id "${a.id}"`);
    assetById.set(a.id, a);
  });
  // A project that names a brand kit may use the kit's assets (brand-logo, brand-font-1, ...) without listing them;
  // the server adds them from the kit, and reports a logo or font the kit does not have (#296).
  if (p.brandKit) {
    for (const [id, mediaType] of brandAssetIds()) if (!assetById.has(id)) assetById.set(id, { id, uri: 'asset://ast-0000000000000000', mediaType });
  }

  const sourceIds = new Set<string>();
  p.sources?.forEach((src, i) => {
    if (!assetById.has(src.asset)) add(['sources', i, 'asset'], `unknown asset id "${src.asset}"; add the file to the manifest's assets first (upload_asset with projectId)`);
    else if (sourceIds.has(src.asset)) add(['sources', i, 'asset'], `asset "${src.asset}" is listed twice`);
    sourceIds.add(src.asset);
  });

  const checkAudioRef = (path: (string | number)[], ref: string | undefined) => {
    if (ref === undefined) return;
    const a = assetById.get(ref);
    if (!a) add(path, `unknown asset id "${ref}"`);
    else if (a.mediaType !== 'audio') add(path, `asset "${ref}" is ${a.mediaType}, expected audio`);
  };
  checkAudioRef(['audio', 'music', 'asset'], p.audio.music?.asset);
  checkAudioRef(['audio', 'voice', 'asset'], p.audio.voice?.asset ?? undefined);
  p.audio.sfx.forEach((s, i) => checkAudioRef(['audio', 'sfx', i, 'asset'], s.asset));
  if (p.audio.voice && !p.audio.voice.asset && !(p.audio.voice.provider && p.audio.voice.text)) {
    add(['audio', 'voice'], 'a voice track needs an audio asset, or a provider and text to generate one');
  }

  const variantIds = new Set<string>();
  p.variants?.forEach((v, i) => {
    if (variantIds.has(v.id)) add(['variants', i, 'id'], `duplicate variant id "${v.id}"`);
    variantIds.add(v.id);
    // The combination as rendered (inherited from output where the variant does not set it).
    if (v.format !== undefined || v.codec !== undefined || v.alpha !== undefined) {
      for (const issue of formatSpecIssues(variantOutput(p.output, v))) add(['variants', i, issue.field], `variant "${v.id}": ${issue.message}`);
    }
  });

  const sceneIds = new Set<string>();
  let cursor = 0;
  // Transitions (#119): some output (the project's own or a variant's) keeps a transparent background.
  const anyAlpha = p.output.alpha === true || (p.variants ?? []).some((v) => variantOutput(p.output, v).alpha === true);
  let previousFrames: number | null = null;
  p.scenes.forEach((s, i) => {
    if (sceneIds.has(s.id)) add(['scenes', i, 'id'], `duplicate scene id "${s.id}"`);
    for (const k of ['if', 'repeat'] as const) if (s[k] !== undefined) add(['scenes', i, k], `${k} is for templates: declare the manifest's variables`);
    sceneIds.add(s.id);

    const hasFrames = s.durationFrames !== undefined;
    const hasSeconds = s.durationSeconds !== undefined;
    if (hasFrames === hasSeconds) {
      add(['scenes', i, 'durationFrames'], 'give exactly one of durationFrames or durationSeconds');
    }
    const frames = sceneFrames(s, p.output.fps);
    if (hasFrames !== hasSeconds && frames < MIN_SCENE_FRAMES) {
      add(['scenes', i, hasSeconds ? 'durationSeconds' : 'durationFrames'], `a scene needs at least ${MIN_SCENE_FRAMES} frames; this scene is ${frames} frame${frames === 1 ? '' : 's'}`);
    }

    if (s.startFrame !== undefined && s.startFrame !== cursor) {
      add(['scenes', i, 'startFrame'], `scenes play back to back: expected startFrame ${cursor}, got ${s.startFrame}`);
    }
    cursor += frames;
    if (s.transitionIn) {
      for (const issue of transitionIssues(s.transitionIn, { index: i, previousFrames, frames, alpha: anyAlpha })) add(['scenes', i, 'transitionIn', ...issue.path], issue.message);
    }
    previousFrames = frames;

    s.assets.forEach((ref, j) => {
      const a = assetById.get(ref);
      if (!a) add(['scenes', i, 'assets', j], `unknown asset id "${ref}"`);
      else if (isSourceMedia(a.mediaType)) add(['scenes', i, 'assets', j], SOURCE_NOT_SHOWN(ref, a.mediaType));
    });

    if (!catalog.engines.includes(s.engine)) {
      add(['scenes', i, 'engine'], `unknown engine "${s.engine}"; available engines: ${catalog.engines.join(', ')}`);
      return;
    }

    const isSourceEngine = (SOURCE_ENGINES as readonly string[]).includes(s.engine);
    if ((s.html !== undefined || s.css !== undefined) && !isSourceEngine) {
      add(['scenes', i, 'html'], `engine "${s.engine}" does not accept html/css; use a template`);
      return;
    }
    // asset:<id> in scene html/css (#299): only this manifest's images, videos and fonts.
    const markup = assetRefsInMarkup(s.html, s.css);
    for (const bad of [...new Set(markup.bad)]) {
      add(['scenes', i, 'html'], `"${bad}" is not an asset reference: write asset:<id> with the id of an entry in this manifest's assets (store ids, paths and query strings are not allowed)`);
    }
    for (const ref of markup.refs) {
      const a = assetById.get(ref.asset);
      if (!a) add(['scenes', i, ref.where], `unknown asset id "${ref.asset}" in asset:${ref.asset}; add it to the manifest's assets first`);
      else if (a.mediaType === 'audio') add(['scenes', i, ref.where], `asset "${ref.asset}" is audio; sound goes in audio.music, audio.voice or audio.sfx, not in scene markup`);
      else if (isSourceMedia(a.mediaType)) add(['scenes', i, ref.where], SOURCE_NOT_SHOWN(ref.asset, a.mediaType));
    }
    if (utf8Bytes(s.html) + utf8Bytes(s.css) > MAX_SOURCE_BYTES) {
      add(['scenes', i, 'html'], `html + css is larger than ${MAX_SOURCE_BYTES} bytes`);
    }
    const seconds = framesToSeconds(frames, p.output.fps);

    if (s.template === undefined) {
      if (!isSourceEngine || s.html === undefined) {
        add(['scenes', i, 'template'], 'a template is required (or html for the html/hyperframes engines)');
        return;
      }
      if (seconds > SOURCE_SCENE_SECONDS.max) {
        add(
          ['scenes', i, hasSeconds ? 'durationSeconds' : 'durationFrames'],
          `html scenes support ${MIN_SCENE_FRAMES} frames to ${SOURCE_SCENE_SECONDS.max}s; this scene is ${seconds.toFixed(2)}s`
        );
      }
      return;
    }
    if (s.html !== undefined) {
      add(['scenes', i, 'html'], 'give either a template or html, not both');
      return;
    }

    const template = catalog.templates[s.template];
    if (!template) {
      const known = Object.keys(catalog.templates).filter((t) => catalog.templates[t]!.engine === s.engine);
      add(
        ['scenes', i, 'template'],
        `unknown template "${s.template}"; templates for engine "${s.engine}": ${known.join(', ') || '(none)'}`
      );
      return;
    }
    if (template.engine !== s.engine) {
      add(['scenes', i, 'template'], `template "${s.template}" belongs to engine "${template.engine}", not "${s.engine}"`);
      return;
    }
    if (seconds < template.minSeconds || seconds > template.maxSeconds) {
      add(
        ['scenes', i, hasSeconds ? 'durationSeconds' : 'durationFrames'],
        `template "${s.template}" supports ${templateDurationLabel(template)}; this scene is ${seconds.toFixed(2)}s`
      );
    }
    const props = template.props.safeParse(s.props);
    if (!props.success) {
      for (const issue of props.error.issues) {
        add(['scenes', i, 'props', ...issue.path.map((k) => k as string | number)], issue.message);
      }
    }
    // Media a template places (#299): entries of this manifest's assets, of the right media type.
    for (const ref of template.mediaAssets?.(s.props) ?? []) {
      const a = assetById.get(ref.asset);
      const path = ['scenes', i, 'props', ...ref.path];
      const allowed = ref.mediaTypes ?? ['image', 'video'];
      if (!a) add(path, `unknown asset id "${ref.asset}"; add it to the manifest's assets first`);
      else if (!allowed.includes(a.mediaType)) add(path, `asset "${ref.asset}" is ${a.mediaType}; expected ${allowed.join(' or ')}`);
    }
    // Built-in icons a template names (#441): known to this server, and built-ins turned on.
    if (catalog.icons !== undefined) {
      for (const ref of template.icons?.(s.props) ?? []) {
        const path = ['scenes', i, 'props', ...ref.path];
        if (catalog.icons === null) add(path, 'built-in icons are turned off on this server (assets.builtins: false); remove the icon');
        else if (!catalog.icons.has(ref.name)) add(path, `unknown icon "${ref.name}"; find built-in icons with list_assets kind=icon q=<word>`);
      }
    }
  });

  p.audio.sfx.forEach((s, i) => {
    if (s.atFrame >= cursor) add(['audio', 'sfx', i, 'atFrame'], `atFrame ${s.atFrame} is after the end of the video (${cursor} frames)`);
  });
  if (p.audio.voice && p.audio.voice.startFrame >= cursor) {
    add(['audio', 'voice', 'startFrame'], `startFrame is after the end of the video (${cursor} frames)`);
  }

  // Cues: end after start, words in order, and time order within each kind (captions and descriptions may overlap).
  const checkCues = (cues: readonly CaptionCue[], at: Array<string | number>) => {
    const last: Record<string, number> = {};
    cues.forEach((c, i) => {
      if (c.end <= c.start) add([...at, i, 'end'], `the cue ends (${c.end}s) before it starts (${c.start}s)`);
      const kind = c.kind ?? 'caption';
      if (last[kind] !== undefined && c.start < last[kind]!) add([...at, i, 'start'], `${kind} cues must be in time order`);
      last[kind] = c.start;
      c.words?.forEach((w, j) => {
        if (w.end < w.start) add([...at, i, 'words', j, 'end'], 'the word ends before it starts');
      });
    });
  };
  checkCues(p.captions.cues ?? [], ['captions', 'cues']);
  // Languages (#300): tracks are other languages than the primary one, each once; burnLanguage is one of them.
  const primary = p.captions.language ?? (p.brief?.language && isLanguageTag(p.brief.language) ? p.brief.language : undefined);
  const tracks = Object.entries(p.captions.tracks ?? {});
  if (tracks.length + 1 > MAX_CAPTION_LANGUAGES) add(['captions', 'tracks'], `at most ${MAX_CAPTION_LANGUAGES} languages (the primary one and ${MAX_CAPTION_LANGUAGES - 1} tracks)`);
  const seen: string[] = [];
  for (const [lang, t] of tracks) {
    if (sameLanguage(lang, primary)) add(['captions', 'tracks', lang], `"${lang}" is the primary language (captions.language); put its cues in captions.cues`);
    else if (seen.some((l) => sameLanguage(l, lang))) add(['captions', 'tracks', lang], `language "${lang}" appears twice`);
    seen.push(lang);
    checkCues(t.cues, ['captions', 'tracks', lang, 'cues']);
  }
  const burn = p.captions.burnLanguage;
  if (burn && !sameLanguage(burn, primary) && !tracks.some(([l]) => sameLanguage(l, burn))) {
    add(['captions', 'burnLanguage'], `"${burn}" is neither the primary language (${primary ?? 'not set'}) nor a key of captions.tracks`);
  }

  const totalSeconds = framesToSeconds(cursor, p.output.fps);
  if (totalSeconds > MAX_PROJECT_SECONDS) {
    add(['scenes'], `project is ${totalSeconds.toFixed(1)}s; the limit is ${MAX_PROJECT_SECONDS}s`);
  }
}

const schemaCache = new WeakMap<TemplateCatalog, ReturnType<typeof makeProjectSchema>>();

/** The manifest schema validated against a template catalog. */
export function makeProjectSchema(catalog: TemplateCatalog) {
  return projectShape.superRefine((p, ctx) => checkProject(p, ctx, catalog));
}

export function projectSchemaFor(catalog: TemplateCatalog) {
  let s = schemaCache.get(catalog);
  if (!s) {
    s = makeProjectSchema(catalog);
    schemaCache.set(catalog, s);
  }
  return s;
}

/** Manifest schema with the built-in catalog. */
export const project = projectSchemaFor(BUILTIN_CATALOG);
/** Shape only (no cross-field rules); used for JSON Schema export. */
export const projectShapeSchema = projectShape;

export type Project = z.infer<typeof projectShape>;
export type ProjectInput = z.input<typeof projectShape>;
export type Scene = z.infer<typeof scene>;
export type SceneInput = z.input<typeof scene>;
export type Asset = z.infer<typeof asset>;
export type AudioSettings = z.infer<typeof audio>;
export type ProjectThemeRef = z.infer<typeof projectTheme>;

/**
 * The project as rendered for one of its variants: `output` takes the
 * variant's size, and its platform (if any) replaces brief.platform. Throws
 * for an unknown variant id.
 */
export function withVariant(p: Project, variantId: string): Project {
  const v = p.variants?.find((x) => x.id === variantId);
  if (!v) throw new Error(`unknown variant "${variantId}"; variants: ${(p.variants ?? []).map((x) => x.id).join(', ') || '(none)'}`);
  return {
    ...p,
    output: variantOutput(p.output, v),
    ...(v.platform ? { brief: { ...(p.brief ?? {}), platform: v.platform } } : {}),
  };
}

/**
 * `output` as a variant renders it: the variant's size, and its format, codec
 * and alpha (#302). A variant that sets `format` takes neither codec nor alpha
 * from output; otherwise it inherits each one it does not set.
 */
export function variantOutput(o: OutputSettings, v: OutputVariant): OutputSettings {
  const { codec: _c, alpha: _a, ...base } = o;
  const inherit = v.format === undefined;
  const codec = v.codec ?? (inherit ? o.codec : undefined);
  const alpha = v.alpha ?? (inherit ? o.alpha : undefined);
  return { ...base, width: v.width, height: v.height, format: v.format ?? o.format, ...(codec !== undefined ? { codec } : {}), ...(alpha !== undefined ? { alpha } : {}) };
}

/**
 * What an engine needs to render one scene: the duration resolved to frames.
 * Engines never see durationSeconds.
 */
export interface RenderScene {
  id: string;
  engine: string;
  template?: string;
  html?: string;
  css?: string;
  durationFrames: number;
  props: Record<string, unknown>;
  assets?: string[];
  /**
   * Keep the content on screen to the last frame instead of animating it out (#382): the scene ends the video (no
   * empty last frame), or the next scene comes in with a transition (which then blends two pictures, not two empty
   * backgrounds). The component templates read it; a scene cut to the next one still animates out.
   */
  holdEnd?: boolean;
}
