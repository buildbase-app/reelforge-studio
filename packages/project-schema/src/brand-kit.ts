import { z } from 'zod';
import { hexColor } from './common';
import { phraseKey, projectGlossary, MAX_GLOSSARY_TERMS } from './glossary';
import { TONE_NAMES } from './direction';
import { contrastRatio, READABILITY, relativeLuminance } from './readability';
import { themeTokensPatch, type ThemeTokens, type ThemeTokensPatch } from './themes';
import { assetRefsInMarkup } from './assetRefs';
import type { Project } from './project';
import type { TemplateCatalog } from './templates';

/**
 * Brand kits (#296): a workspace's brand as one versioned resource. The logo, palette, fonts, voice, end card and
 * watermark a project picks up when it names the kit (`brandKit`), and the brand's rules as machine-readable checks
 * that validate_project reports. Everything here is pure; the server stores kits (one row per version) and checks
 * that every asset id is a stored file of the workspace.
 */

/** Ids the server gives brand kits: "bk_" and lowercase letters and digits. */
export const BRAND_KIT_ID = /^bk_[0-9a-z]{6,40}$/;
export const brandKitId = z.string().regex(BRAND_KIT_ID, 'must be a brand kit id such as "bk_m3x1abc2de34f5" (list_brand_kits)');

/** A project's brand kit (manifest `brandKit`): the newest version unless `version` pins one. */
export const projectBrandKit = z
  .object({
    id: brandKitId,
    version: z.number().int().positive().optional().describe('Pin a version of the kit; default the newest when the project is validated or queued (a render keeps the version it was queued with)'),
  })
  .strict()
  .describe("The workspace's brand kit for this project (list_brand_kits): its theme tokens lie under the project's own, its logos are the assets brand-logo, brand-logo-on-light and brand-logo-on-dark, its fonts brand-font-1.., and validate_project checks its rules");
export type ProjectBrandKit = z.infer<typeof projectBrandKit>;

/** Manifest asset ids a project that names a kit gets from it; a project may refer to them without listing them. */
export const BRAND_LOGO_IDS = { auto: 'brand-logo', onLight: 'brand-logo-on-light', onDark: 'brand-logo-on-dark' } as const;
export const brandFontAssetId = (index: number) => `brand-font-${index + 1}`;
/** Every id a kit may add, with its media type. */
export function brandAssetIds(): Array<[string, 'image' | 'font']> {
  return [...Object.values(BRAND_LOGO_IDS).map((id) => [id, 'image'] as [string, 'image']), ...Array.from({ length: 8 }, (_, i) => [brandFontAssetId(i), 'font'] as [string, 'font'])];
}

/** Most fonts one kit lists. */
export const MAX_BRAND_FONTS = 8;
/** The templates that close a reel (rules.requireEndCard, endCard.template). */
export const END_CARD_TEMPLATES = ['cta-end-card', 'outro', 'logo-reveal'] as const;

/** A stored file of the workspace (upload_asset without projectId). */
const storeAssetId = z.string().regex(/^ast-[0-9a-f]{16}$/, 'must be a stored asset id such as "ast-0123456789abcdef" (upload_asset, without projectId)');

/** Plain text: no control characters. Kit text is data for agents and people; it is never placed into markup unescaped. */
const plainText = (max: number) =>
  z
    .string()
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s), 'must not contain control characters');

export const brandLogo = z
  .object({
    asset: storeAssetId.describe('Id of a stored image of this workspace (PNG, JPEG, WebP, GIF or SVG; SVG is sanitised on upload), uploaded without projectId so every project may use it'),
    safeSpace: z
      .number()
      .min(0)
      .max(2)
      .optional()
      .describe('Clear space to keep around the logo, as a share of its height (0.5 = half its height on every side). Guidance for agents and reviewers; the studio does not draw it'),
  })
  .strict();

export const brandFont = z
  .object({
    asset: storeAssetId.describe('Id of a stored font file of this workspace (TTF, OTF, WOFF or WOFF2), uploaded without projectId; name its family in theme.fontFamily'),
    licenseNote: plainText(300).optional().describe('Who licensed the font and for what, e.g. "SIL OFL 1.1" or "Desktop and video licence, Acme Inc., 2026"'),
  })
  .strict();

export const brandVoice = z
  .object({
    provider: z.string().min(1).max(64).optional().describe('TTS provider id for the voice, e.g. "elevenlabs" (list_providers)'),
    voiceId: z.string().min(1).max(128).optional().describe("The provider's voice id; a project's voice track without one uses it"),
    tone: z.enum(TONE_NAMES).optional().describe(`The brand's tone, one of ${TONE_NAMES.join(', ')} (brief.tone): numbers the agent sets, see validate_project`),
    notes: plainText(1000).optional().describe('Voice and tone in words, for the agent writing copy: e.g. "plain words, second person, no exclamation marks"'),
  })
  .strict();

export const brandEndCard = z
  .object({
    template: z.enum(END_CARD_TEMPLATES).describe('The closing template'),
    durationSeconds: z.number().min(2).max(10).optional(),
    props: z
      .record(z.string(), z.unknown())
      .describe("The template's props, checked against its schema when the kit is saved; a logo is { asset: \"brand-logo\" } (the kit's logo in a project that names the kit)"),
  })
  .strict();

export const LOGO_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

export const brandWatermark = z
  .object({
    logo: z
      .enum(['auto', 'on-light', 'on-dark'])
      .default('auto')
      .describe('Which logo: auto (the one made for the theme background: on-dark for a dark background), on-light or on-dark'),
    corner: z.enum(LOGO_CORNERS).default('top-right'),
    size: z.number().min(4).max(40).default(10).describe('Width of the logo box in layout units (1 % of the shorter side), as the `logo` prop'),
  })
  .strict();

export const brandKitRules = z
  .object({
    strict: z.boolean().optional().describe('Rule violations are errors (validate_project not ok, render refused) instead of warnings'),
    allowedColors: z.array(hexColor).min(1).max(32).optional().describe('The only colours a project may use: every theme colour and colour prop (letter case ignored)'),
    minLogoSize: z.number().min(4).max(60).optional().describe('Smallest logo, in layout units (1 % of the shorter side): every logo and mark size'),
    requireEndCard: z.boolean().optional().describe(`The last scene is an end card (${END_CARD_TEMPLATES.join(', ')})`),
    bannedWords: z
      .array(plainText(60).pipe(z.string().trim().min(1)))
      .max(100)
      .optional()
      .describe('Words or phrases never shown on screen (whole words, letter case ignored), checked in the text props of every scene and in captions'),
    maxFontFamilies: z.number().int().min(1).max(8).optional().describe('Most font families a project uses (theme, captions and font assets)'),
    minContrast: z.number().min(1).max(21).optional().describe(`Smallest contrast of text against the background and surface colours (default ${READABILITY.contrastNormal}, WCAG AA)`),
  })
  .strict();

export const brandKitContent = z
  .object({
    name: plainText(80).pipe(z.string().trim().min(1)).describe('The brand, e.g. "Acme" or "Acme, spring campaign"'),
    description: plainText(500).optional(),
    theme: themeTokensPatch
      .optional()
      .describe('Theme tokens of the brand, laid over the project theme: colors (the palette by role), fontFamily, headingWeight, radius, spacing, motionSpeed, motion, captionStyle'),
    logos: z
      .object({
        onLight: brandLogo.optional().describe('The logo for light backgrounds (usually dark)'),
        onDark: brandLogo.optional().describe('The logo for dark backgrounds (usually light)'),
      })
      .strict()
      .optional(),
    fonts: z.array(brandFont).max(MAX_BRAND_FONTS).optional(),
    voice: brandVoice.optional(),
    glossary: projectGlossary.optional().describe("Spellings and pronunciations of the brand's names (as the project glossary); a project's own entries win"),
    musicMood: plainText(200).optional().describe('Music direction for the agent, e.g. "warm acoustic, 90-110 bpm, no vocals". The studio picks no music itself'),
    endCard: brandEndCard.optional(),
    watermark: brandWatermark.optional().describe('Put the logo in a corner of every built-in template scene that has no logo of its own'),
    rules: brandKitRules.optional(),
  })
  .strict();

export type BrandKitContent = z.infer<typeof brandKitContent>;
export type BrandKitRules = z.infer<typeof brandKitRules>;

export type BrandKitStatus = 'active' | 'archived';

/** A brand kit as the API returns it: one version of its content with the kit's id and lifecycle. */
export interface BrandKit extends BrandKitContent {
  id: string;
  /** The version these fields are; every update adds one. */
  version: number;
  /** The newest version (equal to `version` unless an older one was asked for). */
  latestVersion: number;
  status: BrandKitStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BrandKitIssue {
  path: string;
  message: string;
}

const fmt = (n: number) => (Math.floor(n * 100) / 100).toFixed(2);

/**
 * Warnings about a kit itself, when it is saved: text colours under the contrast minimum against the background and
 * surface (WCAG 2.2 SC 1.4.3, or rules.minContrast), and palette colours the kit's own allowedColors leave out.
 */
export function brandKitWarnings(kit: BrandKitContent): BrandKitIssue[] {
  const out: BrandKitIssue[] = [];
  const c = kit.theme?.colors ?? {};
  const min = kit.rules?.minContrast ?? READABILITY.contrastNormal;
  for (const fg of ['text', 'mutedText'] as const) {
    for (const bg of ['background', 'surface'] as const) {
      const a = c[fg];
      const b = c[bg];
      if (!a || !b) continue;
      const r = contrastRatio(a, b);
      if (r !== null && r < min) out.push({ path: `theme.colors.${fg}`, message: `${fg} ${a} on ${bg} ${b} has a contrast of ${fmt(r)}:1, under ${min}:1` });
    }
  }
  const allowed = kit.rules?.allowedColors?.map((x) => x.toLowerCase());
  if (allowed) {
    for (const [role, v] of Object.entries(c)) {
      if (v && !allowed.includes(v.toLowerCase())) out.push({ path: `theme.colors.${role}`, message: `${v} is not in rules.allowedColors, so every project using this kit would break its own rule` });
    }
  }
  return out;
}

// ---- a project that names a kit ---------------------------------------------

/** Two token patches merged field by field (colors, captionStyle and motion too); `over` wins. */
export function mergeTokenPatches(under: ThemeTokensPatch | undefined, over: ThemeTokensPatch | undefined): ThemeTokensPatch {
  const u = under ?? {};
  const o = over ?? {};
  const out: Record<string, unknown> = { ...u, ...o };
  for (const k of ['colors', 'captionStyle', 'motion'] as const) {
    if (u[k] || o[k]) out[k] = { ...(u[k] as object | undefined), ...(o[k] as object | undefined) };
  }
  return out as ThemeTokensPatch;
}

/** The project's theme with the kit's tokens laid under the project's own inline tokens (the project's base theme stays). */
export function brandKitTheme(theme: Project['theme'], kit: Pick<BrandKitContent, 'theme'>): Project['theme'] {
  if (!kit.theme) return theme;
  if (typeof theme === 'string') return { base: theme, tokens: kit.theme };
  return { base: theme.base, tokens: mergeTokenPatches(kit.theme, theme.tokens) };
}

/** A stored file the kit names, as the asset store has it. */
export interface BrandFile {
  sha256: string;
  contentType: string;
  bytes: number;
  license?: { name: string; source?: string; author?: string; attribution?: string; redistributable: boolean };
}

/** Which logo suits a background: the one made for dark backgrounds on a dark one (WCAG luminance under 0.179). */
export function logoForBackground(kit: Pick<BrandKitContent, 'logos'>, background: string | undefined, choice: 'auto' | 'on-light' | 'on-dark' = 'auto'): 'onLight' | 'onDark' | null {
  const has = { onLight: Boolean(kit.logos?.onLight), onDark: Boolean(kit.logos?.onDark) };
  const want = choice === 'on-light' ? 'onLight' : choice === 'on-dark' ? 'onDark' : (relativeLuminance(background ?? '') ?? 1) < 0.179 ? 'onDark' : 'onLight';
  if (has[want]) return want;
  if (choice !== 'auto') return null;
  const other = want === 'onDark' ? 'onLight' : 'onDark';
  return has[other] ? other : null;
}

/** The props schema's object shape of a template (refinements kept on the object in Zod 4; pipes unwrapped). */
function propsShape(schema: unknown): Record<string, unknown> | null {
  let s = schema as { shape?: Record<string, unknown>; def?: { type?: string; in?: unknown; innerType?: unknown } } | undefined;
  for (let i = 0; i < 5 && s; i++) {
    if (s.shape) return s.shape;
    s = (s.def?.in ?? s.def?.innerType) as typeof s;
  }
  return null;
}

/**
 * The manifest a project that names a kit renders with (#296): the theme with the kit's tokens under the project's,
 * the kit's logos and fonts as manifest assets (brand-logo, brand-logo-on-light, brand-logo-on-dark, brand-font-N),
 * the watermark on every built-in template scene that takes a `logo` and has none, the kit's voice on a voice track
 * that names none, the kit's glossary after the project's own entries, and `brandKit.version` pinned. Pure: the
 * server passes the kit, the stored files and the resolved theme's background. Problems are issues at their paths.
 */
export function applyBrandKit(
  p: Project,
  kit: BrandKit,
  opts: { files: ReadonlyMap<string, BrandFile>; background?: string; catalog?: TemplateCatalog }
): { project: Project; issues: BrandKitIssue[] } {
  const issues: BrandKitIssue[] = [];
  const reserved = new Map(brandAssetIds());
  p.assets.forEach((a, i) => {
    if (reserved.has(a.id)) issues.push({ path: `assets.${i}.id`, message: `"${a.id}" is an asset id the brand kit provides; rename this asset` });
  });
  const assets: Project['assets'] = [];
  const add = (id: string, store: string, mediaType: 'image' | 'font', path: string) => {
    const f = opts.files.get(store);
    if (!f) {
      issues.push({ path: 'brandKit', message: `the brand kit's ${path} (${store}) is no longer in this workspace's asset store; update the kit` });
      return;
    }
    assets.push({ id, uri: `asset://${store}`, mediaType, sha256: f.sha256, contentType: f.contentType, bytes: f.bytes, source: `brand kit ${kit.id} v${kit.version}`, ...(f.license ? { license: f.license } : {}) });
  };
  const auto = logoForBackground(kit, opts.background);
  if (auto) add(BRAND_LOGO_IDS.auto, kit.logos![auto]!.asset, 'image', `logos.${auto}`);
  if (kit.logos?.onLight) add(BRAND_LOGO_IDS.onLight, kit.logos.onLight.asset, 'image', 'logos.onLight');
  if (kit.logos?.onDark) add(BRAND_LOGO_IDS.onDark, kit.logos.onDark.asset, 'image', 'logos.onDark');
  kit.fonts?.forEach((f, i) => add(brandFontAssetId(i), f.asset, 'font', `fonts.${i}`));
  const ids = new Set(assets.map((a) => a.id));
  // A scene that uses a kit asset the kit does not have (a logo for light backgrounds from a kit with only the other).
  p.scenes.forEach((s, i) => {
    const def = s.template ? opts.catalog?.templates[s.template] : undefined;
    const refs = [
      ...(def?.mediaAssets?.(s.props) ?? []).map((r) => ({ asset: r.asset, path: ['scenes', i, 'props', ...r.path].join('.') })),
      ...assetRefsInMarkup(s.html, s.css).refs.map((r) => ({ asset: r.asset, path: `scenes.${i}.${r.where}` })),
    ];
    for (const r of refs) {
      if (reserved.has(r.asset) && !ids.has(r.asset)) issues.push({ path: r.path, message: `the brand kit "${kit.name}" v${kit.version} has no "${r.asset}"${r.asset.startsWith('brand-logo') ? ' (its logos: ' + (Object.keys(kit.logos ?? {}).join(', ') || 'none') + ')' : ''}` });
    }
  });

  // The watermark: the kit's logo in a corner of every built-in template scene that takes a logo and has none.
  let scenes = p.scenes;
  const wm = kit.watermark;
  if (wm) {
    const which = logoForBackground(kit, opts.background, wm.logo);
    const logoId = which === null ? null : wm.logo === 'auto' ? BRAND_LOGO_IDS.auto : BRAND_LOGO_IDS[which];
    if (!logoId) issues.push({ path: 'brandKit', message: `the brand kit's watermark uses the ${wm.logo} logo, and the kit has no such logo` });
    else if (ids.has(logoId)) {
      scenes = p.scenes.map((s) => {
        const def = s.template ? opts.catalog?.templates[s.template] : undefined;
        const props = (s.props ?? {}) as Record<string, unknown>;
        if (!def || props.logo !== undefined || !propsShape(def.props)?.logo) return s;
        return { ...s, props: { ...props, logo: { asset: logoId, corner: wm.corner, size: wm.size } } };
      });
    }
  }

  // The voice: the kit's provider and voice on a voice track that names none.
  let audio = p.audio;
  const v = p.audio.voice;
  if (v && kit.voice && ((!v.provider && kit.voice.provider) || (!v.voiceId && kit.voice.voiceId))) {
    audio = { ...p.audio, voice: { ...v, ...(!v.provider && kit.voice.provider ? { provider: kit.voice.provider } : {}), ...(!v.voiceId && kit.voice.voiceId ? { voiceId: kit.voice.voiceId } : {}) } };
  }

  const glossary = mergeGlossary(p.glossary, kit.glossary);
  if (glossary && glossary.length > MAX_GLOSSARY_TERMS) issues.push({ path: 'glossary', message: `the project's glossary and the brand kit's together have ${glossary.length} terms, more than ${MAX_GLOSSARY_TERMS}` });

  const project: Project = {
    ...p,
    brandKit: { id: kit.id, version: kit.version },
    theme: brandKitTheme(p.theme, kit),
    assets: [...p.assets.filter((a) => !reserved.has(a.id)), ...assets],
    scenes,
    audio,
    ...(glossary ? { glossary: glossary.slice(0, MAX_GLOSSARY_TERMS) } : {}),
  };
  return { project, issues };
}

/** The project's glossary, then the kit's entries for terms the project does not have. */
export function mergeGlossary(own: Project['glossary'], kit: BrandKitContent['glossary']): Project['glossary'] {
  if (!kit?.length) return own;
  const seen = new Set((own ?? []).map((e) => phraseKey(e.term)));
  return [...(own ?? []), ...kit.filter((e) => !seen.has(phraseKey(e.term)))];
}

// ---- the kit's rules ---------------------------------------------------------

const HEX = /^#[0-9a-f]{6}$/i;
const firstFamily = (list: string | undefined) => list?.split(',')[0]?.trim().replace(/^["']|["']$/g, '').toLowerCase() || undefined;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Each tag (`<` to the next `>`) of scene HTML as a space, in one linear pass: what `/<[^>]*>/g` does, without its
 * quadratic time on a long run of `<` with no `>` (scene HTML is caller input). A `<` with no `>` after it stays text.
 */
export function tagsToSpaces(html: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = html.indexOf('<', from);
    if (open < 0) break;
    const close = html.indexOf('>', open + 1);
    if (close < 0) break;
    out += html.slice(from, open) + ' ';
    from = close + 1;
  }
  return out + html.slice(from);
}

/** Every string in props with its path, except asset ids. */
function propStrings(v: unknown, path: string[], out: Array<{ path: string[]; value: string }>) {
  if (typeof v === 'string') out.push({ path, value: v });
  else if (Array.isArray(v)) v.forEach((x, i) => propStrings(x, [...path, String(i)], out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'asset') propStrings(x, [...path, k], out);
  return out;
}

/**
 * The kit's rules checked against the manifest as rendered (after applyBrandKit) and its resolved theme tokens, each
 * problem at the path to change. The caller decides whether they are warnings or errors (rules.strict, the server's
 * validation.brandRules).
 */
export function brandRuleIssues(p: Project, kit: BrandKit, tokens: ThemeTokens | null): BrandKitIssue[] {
  const out: BrandKitIssue[] = [];
  const r = kit.rules ?? {};
  const who = `brand kit "${kit.name}" v${kit.version}`;
  const inline = typeof p.theme === 'object' ? p.theme.tokens : undefined;
  // Where a colour comes from, so the path names what to change: the project's own token, the kit, or the base theme.
  const themePath = (role: string) => {
    const own = inline?.colors?.[role as keyof NonNullable<typeof inline>['colors']];
    const fromKit = kit.theme?.colors?.[role as keyof NonNullable<NonNullable<typeof kit.theme>['colors']>];
    return own !== undefined && own !== fromKit ? `theme.tokens.colors.${role}` : fromKit !== undefined ? 'brandKit' : 'theme';
  };

  if (r.allowedColors) {
    const allowed = new Set(r.allowedColors.map((c) => c.toLowerCase()));
    const bad = (c: unknown): c is string => typeof c === 'string' && HEX.test(c) && !allowed.has(c.toLowerCase());
    if (tokens) {
      for (const [role, c] of Object.entries(tokens.colors)) if (bad(c)) out.push({ path: themePath(role), message: `theme colour ${role} ${c} is not one of the ${who}'s allowedColors` });
      // Caption colours only matter when captions are on.
      if (p.captions.enabled) {
        for (const k of ['color', 'background', 'outline', 'highlightColor', 'highlightTextColor'] as const) {
          const c = p.captions.style?.[k] ?? tokens.captionStyle[k];
          const own = inline?.captionStyle?.[k];
          const fromKit = kit.theme?.captionStyle?.[k];
          const path = p.captions.style?.[k] ? `captions.style.${k}` : own !== undefined && own !== fromKit ? `theme.tokens.captionStyle.${k}` : fromKit !== undefined ? 'brandKit' : 'captions.style';
          if (bad(c)) out.push({ path, message: `caption ${k} ${c} is not one of the ${who}'s allowedColors` });
        }
      }
    }
    p.scenes.forEach((s, i) => {
      for (const x of propStrings(s.props, [], [])) if (bad(x.value)) out.push({ path: ['scenes', i, 'props', ...x.path].join('.'), message: `${x.value} is not one of the ${who}'s allowedColors` });
    });
  }

  if (r.minLogoSize !== undefined) {
    p.scenes.forEach((s, i) => {
      const props = (s.props ?? {}) as Record<string, { size?: unknown } | undefined>;
      for (const k of ['logo', 'mark'] as const) {
        const size = props[k]?.size;
        if (typeof size === 'number' && size < r.minLogoSize!) out.push({ path: `scenes.${i}.props.${k}.size`, message: `the logo is ${size} layout units; the ${who} asks for at least ${r.minLogoSize}` });
      }
    });
  }

  if (r.requireEndCard) {
    const last = p.scenes.length - 1;
    const t = p.scenes[last]?.template;
    if (!t || !(END_CARD_TEMPLATES as readonly string[]).includes(t)) {
      out.push({ path: `scenes.${last}.template`, message: `the ${who} asks for an end card as the last scene (${END_CARD_TEMPLATES.join(', ')})${kit.endCard ? `: add its endCard (${kit.endCard.template}, get_brand_kit)` : ''}` });
    }
  }

  if (r.bannedWords?.length) {
    const words = r.bannedWords.map((w) => ({ w, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(w)}(?![\\p{L}\\p{N}])`, 'iu') }));
    const check = (path: string, text: string) => {
      for (const { w, re } of words) if (re.test(text)) out.push({ path, message: `"${w}" is a banned word of the ${who}` });
    };
    p.scenes.forEach((s, i) => {
      for (const x of propStrings(s.props, [], [])) check(['scenes', i, 'props', ...x.path].join('.'), x.value);
      if (s.html) check(`scenes.${i}.html`, tagsToSpaces(s.html));
    });
    if (p.captions.enabled) {
      p.captions.cues?.forEach((c, i) => check(`captions.cues.${i}.text`, c.text));
      for (const [lang, t] of Object.entries(p.captions.tracks ?? {})) t.cues.forEach((c, i) => check(`captions.tracks.${lang}.cues.${i}.text`, c.text));
    }
  }

  if (r.maxFontFamilies !== undefined && tokens) {
    const families = new Set([firstFamily(tokens.fontFamily), firstFamily(p.captions.style?.fontFamily ?? tokens.captionStyle.fontFamily)].filter(Boolean));
    if (families.size > r.maxFontFamilies) out.push({ path: p.captions.style?.fontFamily ? 'captions.style.fontFamily' : 'theme', message: `${families.size} font families (${[...families].join(', ')}); the ${who} allows ${r.maxFontFamilies}` });
  }

  if (tokens) {
    const min = r.minContrast ?? READABILITY.contrastNormal;
    for (const fg of ['text', 'mutedText'] as const) {
      for (const bg of ['background', 'surface'] as const) {
        const ratio = contrastRatio(tokens.colors[fg], tokens.colors[bg]);
        if (ratio !== null && ratio < min) out.push({ path: themePath(fg), message: `${fg} ${tokens.colors[fg]} on ${bg} ${tokens.colors[bg]} has a contrast of ${fmt(ratio)}:1, under the ${min}:1 of the ${who}` });
      }
    }
  }
  return out;
}
