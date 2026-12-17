import { z } from 'zod';
import { hexColor } from './common';
import { projectGlossary } from './glossary';
import { TONE_NAMES } from './direction';
import { contrastRatio, READABILITY } from './readability';
import { themeTokensPatch } from './themes';

/**
 * Brand kits (#296): a workspace's brand as one versioned resource. The logo, palette, fonts, voice, end card and
 * watermark a project picks up when it names the kit (`brandKit`), and the brand's rules as machine-readable checks
 * that validate_project reports. Everything here is pure; the server stores kits (one row per version) and checks
 * that every asset id is a stored file of the workspace.
 */

/** Ids the server gives brand kits: "bk_" and lowercase letters and digits. */
export const BRAND_KIT_ID = /^bk_[0-9a-z]{6,40}$/;
export const brandKitId = z.string().regex(BRAND_KIT_ID, 'must be a brand kit id such as "bk_m3x1abc2de34f5" (list_brand_kits)');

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
